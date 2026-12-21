"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Coins, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/admin/field";
import { addDeviceTokens, lookupDevice } from "@/actions/devices";

type Found = { id: string; exists: boolean; balance: number };

/** Give tokens to any device id: 1) look up its balance, 2) add a positive amount. Each attempt carries an idempotency key, so a double click or retry cannot add twice. */
export function GiveTokens() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [deviceId, setDeviceId] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [looking, startLookup] = useTransition();
  const [adding, startAdd] = useTransition();
  // One request id per distinct (device, amount): a retry of the same grant reuses it, a changed grant gets a new one.
  const attempt = useRef<{ key: string; id: string } | null>(null);

  const id = deviceId.trim();
  const n = Number(amount);
  const amountOk = amount.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 100000;
  const canAdd = !!found?.exists && found.id === id && amountOk && reason.trim().length >= 3 && !adding;

  function reset() {
    setDeviceId("");
    setFound(null);
    setAmount("");
    setReason("");
    attempt.current = null;
  }

  function check() {
    startLookup(async () => {
      const res = await lookupDevice(id);
      if (!res.ok) return void toast.error(res.error);
      setFound({ id, exists: res.data.exists, balance: res.data.balance });
    });
  }

  function add() {
    const key = `${id}|${n}`;
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const request_id = attempt.current.id;
    startAdd(async () => {
      const res = await addDeviceTokens({ device_id: id, amount: n, request_id, reason });
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.data.duplicate ? `Already added. Balance: ${res.data.balance}` : `Added ${n} tokens. New balance: ${res.data.balance}`);
      setOpen(false);
      reset();
      router.refresh();
    });
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Coins /> Give tokens
      </Button>
      <Dialog open={open} onOpenChange={(o) => !adding && (setOpen(o), !o && reset())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Give tokens to a device</DialogTitle>
            <DialogDescription>Look up the device first, then add tokens. The device must already have opened the app once. Every grant is audit-logged.</DialogDescription>
          </DialogHeader>
          <Field label="Device id" htmlFor="give-device">
            <div className="flex gap-2">
              <Input id="give-device" value={deviceId} onChange={(e) => (setDeviceId(e.target.value), setFound(null))} placeholder="paste the user's device id" autoFocus onKeyDown={(e) => e.key === "Enter" && id && !looking && check()} />
              <Button variant="outline" onClick={check} disabled={!id || looking}>
                {looking ? <Loader2 className="animate-spin" /> : <Search />} Check balance
              </Button>
            </div>
          </Field>
          {found && found.id === id && (found.exists ? <p className="text-sm">Current balance: <strong className="tabular-nums">{found.balance}</strong> tokens</p> : <p className="text-sm text-destructive">Device not found. The app must be opened on that device once.</p>)}
          <Field label="Tokens to add" htmlFor="give-amount" help="A whole number from 1 to 100000.">
            <Input id="give-amount" type="number" min={1} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 25" disabled={!found?.exists} />
          </Field>
          <Field label="Reason" htmlFor="give-reason" help="Recorded in the audit log.">
            <Input id="give-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} disabled={!found?.exists} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => (setOpen(false), reset())} disabled={adding}>Cancel</Button>
            <Button onClick={add} disabled={!canAdd}>
              {adding && <Loader2 className="animate-spin" />} Add tokens
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

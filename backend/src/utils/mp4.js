import fs from 'node:fs';

// Duration in seconds of an MP4/MOV file, read from its `mvhd` header (no ffprobe needed, the media is not decoded).
// Returns undefined when the file is missing or is not a readable MP4.
export function mp4Duration(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(16);
    let pos = 0;
    while (pos + 8 <= size) {
      fs.readSync(fd, head, 0, 16, pos);
      let boxSize = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      let header = 8;
      if (boxSize === 1) {
        boxSize = Number(head.readBigUInt64BE(8));
        header = 16;
      } else if (boxSize === 0) {
        boxSize = size - pos; // box runs to the end of the file
      }
      if (boxSize < header) return undefined;
      if (type === 'moov') {
        const moov = Buffer.alloc(Math.min(boxSize - header, 4 * 1024 * 1024));
        fs.readSync(fd, moov, 0, moov.length, pos + header);
        return mvhdDuration(moov);
      }
      pos += boxSize;
    }
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return undefined;
}

// Same as mp4Duration, but re-read only when the file changes (size / modified time), so a replaced video is
// picked up on the next request without a restart or re-seed.
const durationCache = new Map();
export function mp4DurationCached(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    durationCache.delete(file);
    return undefined;
  }
  const hit = durationCache.get(file);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.duration;
  const duration = mp4Duration(file);
  durationCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, duration });
  return duration;
}

// 17.33 -> "00:00:17" (rounded to the nearest second)
export function formatHMS(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  const t = Math.round(seconds);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
}

// Walk the children of `moov` until `mvhd` (version 0: 32-bit fields, version 1: 64-bit).
function mvhdDuration(moov) {
  let pos = 0;
  while (pos + 8 <= moov.length) {
    const boxSize = moov.readUInt32BE(pos);
    const type = moov.toString('latin1', pos + 4, pos + 8);
    if (boxSize < 8) return undefined;
    if (type === 'mvhd') {
      const v = moov[pos + 8];
      const timescale = moov.readUInt32BE(pos + (v === 1 ? 28 : 20));
      const duration = v === 1 ? Number(moov.readBigUInt64BE(pos + 32)) : moov.readUInt32BE(pos + 24);
      return timescale ? Math.round((duration / timescale) * 100) / 100 : undefined;
    }
    pos += boxSize;
  }
  return undefined;
}

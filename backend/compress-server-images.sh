
#!/usr/bin/env bash
#
# compress-server-images.sh
#
# Compress images in place while keeping filenames and URLs unchanged.
#
# Usage:
#   bash compress-server-images.sh              # dry run
#   bash compress-server-images.sh --apply      # apply compression
#
# Image directory:
#   /var/www/Ai-Photography/backend/public/hair/images/Beard/
#
# PNG without transparency: JPEG data saved under the same .png filename.
# PNG with transparency: stays PNG.
# JPG/JPEG: stays JPEG.
# WEBP: stays WEBP.
#
# Only replaces an image if the output is smaller.
# A complete backup is made before applying changes.

set -euo pipefail

IMAGES_DIR="/var/www/Ai-Photography/backend/public/hair/images/Home"

MODE="${1:-}"
MAX_PIXELS=921600
SKIP_UNDER_KB=200
JPG_QUALITY=80
WEBP_QUALITY=80

if [[ ! -d "$IMAGES_DIR" ]]; then
  echo "ERROR: Images folder not found: $IMAGES_DIR"
  exit 1
fi

if command -v magick >/dev/null 2>&1; then
  IM="magick"
  IDENTIFY="magick identify"
elif command -v convert >/dev/null 2>&1 && command -v identify >/dev/null 2>&1; then
  IM="convert"
  IDENTIFY="identify"
else
  echo "ImageMagick missing. Install with:"
  echo "sudo apt-get update && sudo apt-get install -y imagemagick"
  exit 1
fi

APPLY=false
if [[ "$MODE" == "--apply" ]]; then
  APPLY=true
elif [[ -n "$MODE" ]]; then
  echo "Usage:"
  echo "  bash compress-server-images.sh"
  echo "  bash compress-server-images.sh --apply"
  exit 1
fi

IMAGES_DIR="$(cd "$IMAGES_DIR" && pwd)"
BACKUP_DIR="${IMAGES_DIR%/}_backup_$(date +%Y%m%d_%H%M%S)"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

if $APPLY; then
  echo "Creating backup: $BACKUP_DIR"
  cp -a "$IMAGES_DIR" "$BACKUP_DIR"
else
  echo "DRY RUN: No images will be changed."
  echo "Use --apply to compress images."
fi

echo
echo "Images folder: $IMAGES_DIR"
echo

total_before=0
total_after=0
changed=0
skipped=0
failed=0

while IFS= read -r -d '' file; do
  rel="${file#"$IMAGES_DIR"/}"
  ext="${file##*.}"
  ext="$(printf '%s' "$ext" | tr '[:upper:]' '[:lower:]')"

  before=$(stat -c%s "$file")
  original_kb=$(( (before + 1023) / 1024 ))

  if (( before < SKIP_UNDER_KB * 1024 )); then
    echo "SKIP  $rel ($original_kb KB, under 200 KB)"
    skipped=$((skipped + 1))
    continue
  fi

  # Keep animated GIF-like frames out of scope: process only first frame
  # for supported formats, matching the original script's behavior.
  out="$WORK_DIR/output.$ext"
  rm -f "$out"
  note=""

  case "$ext" in
    png)
      opaque=$($IDENTIFY -format '%[opaque]' "$file[0]" 2>/dev/null || echo "False")

      if [[ "$opaque" == "True" || "$opaque" == "true" ]]; then
        # No transparency: compress as JPEG data.
        # Filename remains .png to preserve the existing URL.
        if ! "$IM" "$file[0]" \
          -resize "${MAX_PIXELS}@>" \
          -strip \
          -background white \
          -alpha remove \
          -alpha off \
          -quality "$JPG_QUALITY" \
          -sampling-factor 4:2:0 \
          -interlace JPEG \
          "JPEG:$out"; then
          echo "ERROR $rel (PNG to JPEG compression failed)"
          failed=$((failed + 1))
          continue
        fi
        note="JPEG data, filename remains .png"
      else
        # Transparency exists: keep a real PNG.
        if ! "$IM" "$file[0]" \
          -resize "${MAX_PIXELS}@>" \
          -strip \
          "PNG32:$out"; then
          echo "ERROR $rel (transparent PNG compression failed)"
          failed=$((failed + 1))
          continue
        fi
        note="transparent PNG preserved"
      fi
      ;;

    jpg|jpeg)
      if ! "$IM" "$file" \
        -auto-orient \
        -resize "${MAX_PIXELS}@>" \
        -strip \
        -quality "$JPG_QUALITY" \
        -sampling-factor 4:2:0 \
        -interlace JPEG \
        "JPEG:$out"; then
        echo "ERROR $rel (JPEG compression failed)"
        failed=$((failed + 1))
        continue
      fi
      note="JPEG compressed"
      ;;

    webp)
      if ! "$IM" "$file" \
        -resize "${MAX_PIXELS}@>" \
        -strip \
        -quality "$WEBP_QUALITY" \
        "WEBP:$out"; then
        echo "ERROR $rel (WEBP compression failed)"
        failed=$((failed + 1))
        continue
      fi
      note="WEBP compressed"
      ;;

    *)
      continue
      ;;
  esac

  if [[ ! -s "$out" ]]; then
    echo "ERROR $rel (output file is empty)"
    failed=$((failed + 1))
    continue
  fi

  after=$(stat -c%s "$out")
  compressed_kb=$(( (after + 1023) / 1024 ))

  # Keep original if compression does not save space.
  if (( after >= before )); then
    echo "KEEP  $rel ($original_kb KB, output $compressed_kb KB)"
    skipped=$((skipped + 1))
    continue
  fi

  total_before=$((total_before + before))
  total_after=$((total_after + after))
  changed=$((changed + 1))

  echo "DONE  $rel: $original_kb KB -> $compressed_kb KB [$note]"

  if $APPLY; then
    # Replace file contents without changing its path or filename.
    cat "$out" > "$file"
  fi

done < <(
  find "$IMAGES_DIR" -type f \
    \( -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.webp' \) \
    -print0 | sort -z
)

echo
echo "========== SUMMARY =========="
echo "Compressed files: $changed"
echo "Skipped/kept:     $skipped"
echo "Failed:           $failed"
echo "Compressed total: $((total_before / 1024 / 1024)) MB -> $((total_after / 1024 / 1024)) MB"

if $APPLY; then
  echo
  echo "Compression completed."
  echo "Backup location: $BACKUP_DIR"
  echo "Check image loading and MIME types before purging Cloudflare cache."
else
  echo
  echo "Dry run finished. No files were changed."
  echo "Run with --apply to perform compression."
fi

#!/bin/sh
# Rebuilds the contact-card art from logo/IMPEX-logo-2048.png with ImageMagick only ($0, no network):
#   contact-icon.png   512x512 transparent, the mascot fills the frame with ~5% padding (the website's "Save IMPEX Contact" icon)
#   contact-photo.png  256x256 transparent, same picture, small enough for the .vcf PHOTO field
#   contact-poster.jpg 1170x2532 portrait poster (iPhone screen shape) to set as the contact's photo/poster
#   contact-banner.jpg 1600x640 wide banner for the website (link preview + page)
# Run from the repository root: sh scripts/make-contact-art.sh [bold-font.otf [regular-font.otf]] (default: Inter).
set -eu
SRC=logo/IMPEX-logo-2048.png
OUT=src/public/web
FONT=${1:-/usr/share/fonts/opentype/inter/Inter-Bold.otf}
FONT_REG=${2:-/usr/share/fonts/opentype/inter/Inter-Regular.otf}
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

# 1. The mascot alone: cut to its visible pixels (alpha above 3% so the faint glow does not push the frame out), keep the glow.
convert "$SRC" -background none -channel A -threshold 3% +channel -format '%@' info: > "$TMP/box"
convert "$SRC" -crop "$(cat "$TMP/box")" +repage "$TMP/cut.png"
side=$(identify -format '%[fx:max(w,h)]' "$TMP/cut.png")
convert "$TMP/cut.png" -background none -gravity center -extent "${side}x${side}" "$TMP/mascot.png"

# 2. Square transparent icon: the mascot is 90% of the frame (5% padding each side). A round crop (iOS contact photo) still clears the four tips.
#    A faint dark shadow under it keeps the white body readable on a light background and is invisible on a dark one.
for size in 512 256; do
  inner=$((size * 90 / 100)); blur=$((size / 128 + 1)); drop=$((size / 100 + 1))
  convert "$TMP/mascot.png" -resize "${inner}x${inner}" \( +clone -background black -shadow "35x${blur}+0+${drop}" \) +swap -background none -layers merge +repage \
    -gravity center -extent "${size}x${size}" -strip -define png:compression-level=9 "$TMP/icon-$size.png"
done
cp "$TMP/icon-512.png" "$OUT/contact-icon.png"
cp "$TMP/icon-256.png" "$OUT/contact-photo.png"

# 3. Portrait poster: dark, soft light behind the mascot, wordmark and one line.
convert -size 1170x2532 radial-gradient:'#2a2d3a-#0d0e13' -gravity center \
  \( "$TMP/mascot.png" -resize 900x900 \) -geometry +0-180 -composite \
  -font "$FONT" -pointsize 150 -kerning 28 -fill white -gravity south -annotate +0+520 'IMPEX' \
  -font "$FONT_REG" -pointsize 54 -kerning 2 -fill '#b9bccb' -gravity south -annotate +0+400 'Your AI assistant in iMessage' \
  -depth 8 -strip -sampling-factor 4:2:0 -quality 86 "$OUT/contact-poster.jpg"

# 4. Wide banner.
convert -size 1600x640 radial-gradient:'#2a2d3a-#0d0e13' -gravity center \
  \( "$TMP/mascot.png" -resize 440x440 \) -geometry -520+0 -composite \
  -font "$FONT" -pointsize 150 -kerning 24 -fill white -gravity west -annotate +620-40 'IMPEX' \
  -font "$FONT_REG" -pointsize 48 -kerning 1 -fill '#b9bccb' -gravity west -annotate +624+90 'Your AI assistant in iMessage' \
  -depth 8 -strip -sampling-factor 4:2:0 -quality 86 "$OUT/contact-banner.jpg"
ls -l "$OUT"/contact-*

#!/usr/bin/env bash
# The demo app's `system-ui` / `sans-serif` text in the desktop's own UI face (Selawik: Segoe UI metrics, OFL)
# instead of the build machine's default. Only the generic names change: a page that names a font, or loads
# its own, keeps it. Linux only; never fails a run.
set -u
[ "$(uname -s)" = Linux ] || exit 0
src="$(cd "$(dirname "$0")/../report/fonts" && pwd)" || exit 0
mkdir -p "$HOME/.local/share/fonts" "$HOME/.config/fontconfig"
cp "$src"/selawk.ttf "$src"/selawkb.ttf "$HOME/.local/share/fonts/" || exit 0
cat > "$HOME/.config/fontconfig/fonts.conf" <<'X'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>~/.local/share/fonts</dir>
  <match target="pattern"><test name="family" qual="any"><string>system-ui</string></test><edit name="family" mode="prepend" binding="strong"><string>Selawik</string></edit></match>
  <match target="pattern"><test name="family" qual="any"><string>sans-serif</string></test><edit name="family" mode="prepend" binding="strong"><string>Selawik</string></edit></match>
  <match target="pattern"><test name="family" qual="any"><string>Segoe UI</string></test><edit name="family" mode="prepend" binding="strong"><string>Selawik</string></edit></match>
</fontconfig>
X
fc-cache -f >/dev/null 2>&1 || true
echo "desktop fonts: system-ui -> $(fc-match system-ui), sans-serif -> $(fc-match sans-serif)"

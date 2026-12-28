# IMPEX's own computer (ADR-0469): a small Linux desktop with a browser, an office and the usual tools, all from Debian's own packages.
FROM docker.io/library/debian:trixie-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      nodejs npm python3 python3-pip python3-venv git curl ca-certificates sudo procps psmisc iproute2 less nano jq ripgrep zip unzip xz-utils file \
      build-essential ffmpeg imagemagick poppler-utils pandoc sqlite3 \
      xvfb xauth x11-utils openbox xdotool wmctrl scrot xclip xterm pcmanfm mousepad \
      chromium libreoffice-writer libreoffice-calc libreoffice-impress libreoffice-gtk3 \
      tesseract-ocr fonts-dejavu fonts-liberation fonts-noto-core fonts-noto-color-emoji locales tzdata \
 && apt-get clean && rm -rf /var/lib/apt/lists/* \
 && sed -i 's/^# en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen && locale-gen \
 && useradd -m -u 1000 -s /bin/bash impex && echo 'impex ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/impex && chmod 440 /etc/sudoers.d/impex
COPY computer.mjs /opt/computer/computer.mjs
ENV LANG=en_US.UTF-8 DISPLAY=:1 HOME=/home/impex
USER impex
WORKDIR /home/impex
EXPOSE 8090
CMD ["node", "/opt/computer/computer.mjs"]

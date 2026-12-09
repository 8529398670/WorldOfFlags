# App icon

icon.svg is the source of every icon. icon-square.svg is the same picture
without rounded corners (iOS rounds it), and icon-maskable.svg keeps the
picture inside the maskable safe zone. To make the files in static/ again:

    cp misc/icon/icon.svg static/favicon.svg
    rsvg-convert -w 512 -h 512 misc/icon/icon.svg -o static/icon-512.png
    rsvg-convert -w 192 -h 192 misc/icon/icon.svg -o static/icon-192.png
    rsvg-convert -w 180 -h 180 misc/icon/icon-square.svg -o static/apple-touch-icon.png
    rsvg-convert -w 512 -h 512 misc/icon/icon-maskable.svg -o static/icon-maskable-512.png
    for n in 16 32 48; do rsvg-convert -w $n -h $n misc/icon/icon.svg -o /tmp/f$n.png; done
    magick /tmp/f16.png /tmp/f32.png /tmp/f48.png static/favicon.ico

The globe is the 1f30e emoji from Twemoji (https://github.com/jdecked/twemoji),
Copyright 2019 Twitter, Inc and other contributors, licensed under CC-BY 4.0
(https://creativecommons.org/licenses/by/4.0/).

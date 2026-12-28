# Same Frame

A photobooth for two people in two different places. One person opens a booth and sends the link, both see each other live, and one countdown takes both photos at the same moment. They decorate the strip together and each save a copy.

Plain HTML, CSS and JavaScript. No build step, no accounts, no server that stores photos.

## Run it locally

    node serve.mjs

Then open http://localhost:4310 in two windows.

## How it works

- `js/net.js`: finds the other browser through PeerJS, keeps the connection alive, reconnects, and works out the clock difference so both cameras fire together.
- `js/camera.js`: camera access and still capture.
- `js/app.js`: the booth, countdown and photo swap.
- `js/finish.js`: shared decorating and saving.
- `js/render.js`, `js/stickers.js`, `js/gif.js`: the print, the sticker art and the GIF writer.

Photos and video go directly between the two browsers over WebRTC. PeerJS's free cloud service only introduces them. There is no relay server, so some strict networks can't connect; one can be added in `js/net.js`.

Code and art were made with AI assistance. PeerJS is MIT licensed. The fonts are under the SIL Open Font License, except Special Elite, which is under Apache 2.0.

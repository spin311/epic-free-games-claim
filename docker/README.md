# Free Game Claimer in Docker

Runs Firefox with Free Game Claimer in a container, so games are claimed on a server, NAS or Raspberry Pi (64-bit) while your computer is off. You open that Firefox as a web page to sign in to your stores. After that it works by itself.

It needs about 1 GB of memory and 1.2 GB of disk space.

## Start

```
docker run -d --name free-game-claimer --restart unless-stopped --stop-timeout 30 \
  -p 127.0.0.1:5800:5800 -e TZ=Europe/London -v fgc:/config \
  ghcr.io/spin311/free-game-claimer
```

Set `TZ` to your [time zone](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones). With Docker Compose, download [compose.yml](compose.yml) and run `docker compose up -d`.

1. Open http://localhost:5800. On a server, first run `ssh -L 5800:127.0.0.1:5800 you@your-server` on your own computer and keep it open.
2. Sign in to your stores in that Firefox. Tick "Remember me" where a store offers it.
3. Click the Free Game Claimer icon in the toolbar and choose your stores and schedule. GOG, IndieGala, Prime Gaming and Epic's 100%-off sales ask for access when you turn them on.
4. Press Claim now, or wait: the first claim runs 30 minutes after the start.

Then close the page. Firefox keeps running in the container. To paste a password, open the panel with the three dots on the left edge and use its clipboard box.

## When it needs you

Epic sometimes shows a captcha, and a store can sign you out. Nothing outside the page tells you, so open it now and then. A red "!" on the icon means a store needs you, and the popup says what to do.

## Open it from other devices

Whoever opens the page is inside your signed-in store accounts. That's why the command above opens it only on the machine itself. To reach it from your home network, set a password and turn on HTTPS. Replace `your-password` with one of your own first:

```
docker run -d --name free-game-claimer --restart unless-stopped --stop-timeout 30 \
  -p 5800:5800 -e TZ=Europe/London -v fgc:/config \
  -e SECURE_CONNECTION=1 -e WEB_AUTHENTICATION=1 \
  -e WEB_AUTHENTICATION_USERNAME=me -e WEB_AUTHENTICATION_PASSWORD=your-password \
  ghcr.io/spin311/free-game-claimer
```

Open https://your-server:5800. The browser warns about the certificate because the container made it itself. Don't open the port to the internet: use a VPN or the SSH command above. Ports published by Docker usually bypass `ufw`.

The page refuses requests from other websites, and without a password it also refuses domain names such as `games.example.com`. Behind a reverse proxy, set the password and let the proxy pass the original `Host` header on with its port (nginx: `proxy_set_header Host $http_host;`).

## Update

The extension updates itself. The image is rebuilt every week on the latest `jlesage/firefox`, which follows new Firefox versions with some delay:

```
docker pull ghcr.io/spin311/free-game-claimer
docker stop free-game-claimer
docker rm free-game-claimer
```

Then run the start command again. With Compose: `docker compose pull && docker compose up -d`. Your sign-ins and settings are in the `fgc` volume and stay.

Older images are tagged by date, such as `:2027-01-06`. To go back to one, add `-e FF_CUSTOM_ARGS=--allow-downgrade` to the start command, or Firefox refuses to open a profile that a newer version has used.

## Second account

Start another container with its own name, port and volume, such as `--name fgc-2 -p 127.0.0.1:5801:5800 -v fgc2:/config`.

## Remove

`docker stop free-game-claimer`, `docker rm free-game-claimer`, then `docker volume rm fgc`, which deletes the sign-ins too.

## How it's built

The image is [jlesage/firefox](https://github.com/jlesage/docker-firefox), whose [other settings](https://github.com/jlesage/docker-firefox#environment-variables) work here too, plus one [Firefox policy file](rootfs/etc/firefox/policies/policies.json). The policy:

- installs the extension from Firefox Add-ons and puts it in the toolbar,
- reopens the last session after a restart, so sign-ins kept in session cookies survive,
- lets background tabs run at normal speed, because Firefox slows them and Epic's checkout can then time out,
- turns off page thumbnails, which load open pages a second time, signed out.

A [start script](rootfs/etc/cont-init.d/11-page-guard.sh) makes the page refuse other websites, which could otherwise control this Firefox from a tab in your own browser.

Build and check it with `docker build -t fgc docker && docker/smokeTest.sh fgc` from the repository's root (needs `curl` and `jq`).

# Shared edge proxy (example)

One Caddy owns ports 80/443 and routes by host name to the apps on the Docker network `edge`.
The full walkthrough (including moving draw-and-play over) is in `docs/deploy.md`.

```sh
docker network create edge

# host names, one DNS record each pointing at this server
printf 'CRATE_PLANNER_SITE=getraenke.example.org\nDRAW_AND_PLAY_SITE=turnier.example.org\n' > edge.env

docker compose --env-file edge.env up -d      # run in docker/edge/

# crate-planner (repo root): joins `edge` with the alias crate-planner
docker compose up -d

# reload after editing the Caddyfile
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

The app stacks must not publish ports 80/443 themselves.

# Seated-player load test

Simulated players sign up, sit down, think, act and make the web client's background requests. The test
then cuts every connection at once, checks that everyone gets their seat back, and checks that every chip
is accounted for.

It only ever starts its own local server with an empty, throwaway database. It takes no address, so it
cannot be pointed at a live site.

```bash
cd app
node tools/table-load/run.mjs --players 60 --seconds 60
node tools/table-load/run.mjs --mode tournament --players 144
node tools/table-load/run.mjs --players 360 --history 67000 --slow
```

- `--history 67000` fills the database like an established site. Always use it for capacity figures: a slow
  query does not show on an empty database.
- `--slow` (macOS) runs the server on the efficiency cores, closer to a small cloud CPU. Every result states
  the server's measured speed; run `node tools/table-load/speed.mjs` on your own host to compare.
- `--help` lists the other options.

The exit code is 0 only when the run stays inside the limits in `policy.mjs`, nothing in `mustBeZero` is above
zero, and the load generator kept up (`trustworthy`). `longPauses` lists the moments the server stood still.

Not covered: the network, TLS and the proxy in front of a deployed site, and browsers' own rendering.
Close other heavy programs first; a busy machine makes the figures worse.

# emberfall-ashen-vale-tactics

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/iammai0816/emberfall-ashen-vale-tactics/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/iammai0816/emberfall-ashen-vale-tactics/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

**Emberfall Tactics — The Ashen Vale** — a complete turn-based tactics campaign
for the desktop browser. Command five heroes (Knight, Archer, Pyromancer,
Cleric, Rogue) across three chapters on a 12×9 grid: the Ford of Ashes, the
Emberwood Ambush, and the Cinder Warden upon his ruined shrine.

Every hero moves and acts each phase, with BFS movement over terrain that
matters — Emberwood and shrines grant cover, cinder hills extend ranged reach,
blackwater forces you over the bridge. Hover a foe for a full damage forecast
(damage, hit %, crit, counterattack) before you commit; each hero carries a
signature special on a 3-turn cooldown (Aegis Oath, Ember Volley, Cinder Nova,
Dawn Mend, Shadowstep). The enemy AI focus-fires your weakest reachable hero
and takes cover as it advances. Turn-order panel, undo-move, synthesized
WebAudio music and effects, particles, projectiles, victory rank — zero
network requests, no libraries.

Controls: click to select / move / attack (click a foe twice to confirm) ·
Arrows/WASD cursor · Enter confirm · Tab next hero · Space end turn ·
U undo move · Esc cancel · H help · P pause · M mute · R restart chapter.

## Run it

```sh
node serve.ts
# then open http://localhost:8080 — or just open game/index.html in Chrome
```

Hand in / rebuild the dossier with `MAKEFUN_OUTPUT_DIR=out node main.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=x2cehm2b&utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600) · AI agents build software for cash rewards</sub>

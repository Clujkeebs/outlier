# OUTLIER

**Name the answer nobody else would.** A terminal word game for you and your friends.

```
  ___  _   _ _____ _     ___ _____ ____
 / _ \| | | |_   _| |   |_ _| ____|  _ \
| | | | | | | | | | |    | ||  _| | |_) |
| |_| | |_| | | | | |___ | || |___|  _ <
 \___/ \___/  |_| |_____|___|_____|_| \_\
```

Every launch is 7 prompts, 25 seconds each. Type any correct answer. The **rarer** it is, the higher your ship flies:

| Altitude | Points | Example for *"Name a fruit"* |
|---|---|---|
| Launchpad | 10 | apple |
| Stratosphere | 25 | mango |
| Low Orbit | 45 | pomegranate |
| The Moon | 65 | passion fruit |
| Deep Space | 85 | lychee |
| **OUTLIER** | 100 | mangosteen |

Wrong answers cost nothing, so keep guessing until the clock runs out. Land The Moon or higher on consecutive rounds for combo bonuses.

## Install

**No Node or npm needed.** One line, and it updates itself after that.

macOS / Linux:
```sh
curl -fsSL outlier-world-production.up.railway.app/install | sh
# no curl? use wget:
wget -qO- outlier-world-production.up.railway.app/install | sh
```

Windows (PowerShell):
```powershell
irm outlier-world-production.up.railway.app/win | iex
# from Command Prompt instead of PowerShell:
powershell -c "irm outlier-world-production.up.railway.app/win | iex"
```

Then type `outlier`. If Node 18+ is missing, the installer puts a private copy in `~/.outlier/node`; nothing else on your system changes.

Already have Node? `npx github:Clujkeebs/outlier` plays instantly, or `npm install -g github:Clujkeebs/outlier` installs the command.

**Updates:** every launch checks GitHub and installs a newer version in the background (installer and npm installs); restart to play it. `outlier update` forces it. Your progress in `~/.outlier` is always kept.

## Modes

- **Daily Launch**: the same 7 questions for everyone, resets at midnight. Keep a streak and compare share grids:
  ```
  OUTLIER Daily #1 · 285 pts
  ⬜🟦🟩⬛🟧🟪⬜
  ```
- **Campaign**: 60 missions across 6 sectors, each with its own rule (starting letters, blitz clock, sudden death, The-Moon-or-better only). Up to 3 stars each.
- **Unlimited**: endless launches with power-ups (Tab scanner hints a rare answer, Ctrl-O adds 10 seconds). Never repeats questions you've seen lately.
- **Rapid Fire**: one category, 45 seconds, name as many as you can. Every answer scores its rarity; hot streaks add more.
- **Survival**: endless questions, 3 lives, the clock shrinks every round.
- **Word Lab**: optional spelling puzzles ("a word that starts with CO and ends with TY"), 109k of them.
- **Party**: 2–8 friends on one keyboard. Answers stay secret until the reveal, and an answer nobody else gave earns **+15**.
- **Online rooms**: one friend hosts, everyone else joins from their own terminal:
  ```sh
  outlier host                    # shows the address to share
  outlier join 192.168.1.20       # friends on the same wifi
  ```
  For play over the internet, expose the host's port (default 7777) with [Tailscale](https://tailscale.com), `ngrok tcp 7777`, or a router port-forward. `outlier serve [port]` runs a room server that resets after each game.
- **Challenge codes**: every Unlimited result prints a code. A friend runs `outlier challenge OUT-…` to play your exact questions and beat your score.

## World board

When a world server is set, your Daily Launch result joins a shared leaderboard and the results show what share of real players gave each of your answers. Only your callsign, a random player id, your score and your answers are sent. Play offline with `OUTLIER_OFFLINE=1`. Run your own server with `node server/index.js` (needs `PORT`, optional `DATA_DIR`) and point the game at it with `OUTLIER_SERVER=https://your-host`.

## Answers

- **Autocorrect**: typos, swapped letters, sound-alike spellings (brocolli, pinapple, watermellon), missing spaces and plurals are all fixed, and the reveal says what it corrected. A correctly spelled real word is never turned into a different answer.
- **Wildcard**: if your answer isn't on our list, press enter again to play it anyway (+25, once per game). Wildcards are saved to `~/.outlier/claims.txt`; open a pull request adding good ones to the bank.
- **OUTLIER (100 pts)** is reserved for genuinely deep cuts. Fast answers earn up to +10, and The Moon or better in a row builds a combo.

## Progress

50 levels and 11 ranks (Cadet to Galactic Legend), daily quests, stardust ✦, supply crates (ships, exhaust trails, themes, titles, power-ups; an Epic or better at least every 10 crates), a codex of every answer you've found, and achievement unlocks.

## Questions

`outlier count` prints the exact numbers.

- **Hand-written "Name a ___" categories**: pop culture (movies, shows, games, music, athletes, brands, fast food), everyday things, food, animals, places, sports and more, each with six rarity tiers, in [`src/bank.js`](src/bank.js), [`src/bank2.js`](src/bank2.js) and [`src/bank3.js`](src/bank3.js).
- **Letter variants** of those ("Name a rapper that starts with K").
- **Word Lab puzzles** generated from the [SCOWL](http://wordlist.aspell.net/) English word lists, ranked by how common each word is. Only in Word Lab.

## Commands

```
outlier                  menu
outlier campaign         60 missions
outlier rapid            rapid fire
outlier survival         survival
outlier wordlab          spelling puzzles
outlier crates           supply crates
outlier quests           daily quests
outlier codex            answers you've found
outlier update           update now (progress kept)
outlier daily            today's launch
outlier play             unlimited
outlier party            same keyboard
outlier host             host an online room
outlier join <ip[:port]> join a room
outlier serve [port]     dedicated room server
outlier challenge <code> beat a friend's run
outlier hangar           unlockables
outlier stats            flight log
outlier count            how many prompts exist
--name <callsign>
```

## Contributing

Add or improve a category in the bank files: six tiers from most common to rarest, separated by ` / `, with alternate spellings joined by `|`. Run `npm test` before opening a pull request.

To rebuild the word data: download a SCOWL release, then run `npm run build:words -- /path/to/scowl-dir`.

## License

MIT for the code. Word data is derived from SCOWL © Kevin Atkinson and contributors; see [`src/data/SCOWL-LICENSE.txt`](src/data/SCOWL-LICENSE.txt).

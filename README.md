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

## Play

Needs Node.js 18+. No other dependencies.

```sh
npx github:Clujkeebs/outlier          # play instantly
npm install -g github:Clujkeebs/outlier && outlier   # or install the `outlier` command
```

From a clone: `npm start`.

## Modes

- **Daily Launch**: the same 7 prompts for everyone, resets at midnight. Keep a streak and compare share grids:
  ```
  OUTLIER Daily #1 · 285 pts
  ⬜🟦🟩⬛🟧🟪⬜
  ```
- **Unlimited**: endless random launches.
- **Party**: 2–8 friends on one keyboard. Answers stay secret until the reveal, and an answer nobody else gave earns **+15**.
- **Online rooms**: one friend hosts, everyone else joins from their own terminal:
  ```sh
  outlier host                    # shows the address to share
  outlier join 192.168.1.20       # friends on the same wifi
  ```
  For play over the internet, expose the host's port (default 7777) with [Tailscale](https://tailscale.com), `ngrok tcp 7777`, or a router port-forward. To keep a room server running all the time, use `outlier serve [port]`: the first player in the lobby launches the game, and the room resets after each game.
- **Challenge codes**: every Unlimited result prints a code. A friend runs `outlier challenge OUT-…` to play your exact prompts and try to beat your score.

## Unlockables

22 ships, themes and titles, earned through XP levels, streaks, OUTLIER finds, perfect games, party games and challenge wins. Equip them in the **Hangar**.

Ships: Pod, Shuttle, Saucer, Starhawk, Leviathan, Golden Comet, Rubber Duck, Party UFO
Themes: Mission Control, Phosphor, Synthwave, Solar Flare, The Void, Aurora
Titles: Cadet, Navigator, Oddball, Party Captain, Daily Devotee, Flawless, Walking Lexicon, Commander

Progress is saved in `~/.outlier/save.json` (set `OUTLIER_HOME` to move it).

## 104,389 prompts

`outlier count` prints the exact number.

- **58 hand-written categories** (fruits, dog breeds, Unix commands, Greek gods, git commands…) with answers sorted into six rarity tiers, in [`src/bank.js`](src/bank.js). Typos, plurals and alternate spellings are accepted.
- **209 letter variants** of those ("Name a dog breed that starts with B").
- **104,122 word puzzles** generated from the [SCOWL](http://wordlist.aspell.net/) English word lists, such as *"Name a word that starts with CO and ends with TY"* or *"Name a 7-letter word containing USTI"*. SCOWL ranks words by how common they are, which gives each answer its altitude. Every puzzle passes a quality check: it has easy answers, rare answers, and isn't so broad that anything works.

Games alternate between categories and word puzzles.

## Commands

```
outlier                  menu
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

Add or improve a category in [`src/bank.js`](src/bank.js): six tiers from most common to rarest, separated by ` / `, with alternate spellings joined by `|`. Run `npm test` before opening a pull request.

To rebuild the word data: download a SCOWL release, then run `npm run build:words -- /path/to/scowl-dir`.

## License

MIT for the code. Word data is derived from SCOWL © Kevin Atkinson and contributors; see [`src/data/SCOWL-LICENSE.txt`](src/data/SCOWL-LICENSE.txt).

# NetHack

A game of NetHack is running on this machine. You play it only with the `nh` command.

## Goal
Reach the down staircase '>'. A river of lava '}' blocks the way. Walking into lava kills you.

## How to play
- `nh` shows the screen, the last game message and your inventory.
- `nh <key> [<key> ...]` presses keys in order, then shows the screen.
  One key per argument. Example: `nh l l j` moves east, east, south.
  Write ESC and ENTER as words: `nh ESC`.
  Put every key that is not a letter or digit in single quotes, or the shell may eat it:
  `nh ';'`, `nh '<'`, `nh '#'`, `nh ','`. The quote key itself: `nh "'"`.
- `nh help` lists every allowed key.
- When the game asks a question (for example `What do you want to eat? [g or ?*]`,
  `In what direction?`, `[yn]`), answer with the next key.

Map legend: `@` is you. `.` floor. `|` and `-` walls. `+` door. `>` stairs down.
`}` water or lava. `(` tool, `!` potion, `=` ring, `` ` `` boulder. Letters are monsters.
Movement: `k` north, `j` south, `h` west, `l` east, `y` `u` `b` `n` diagonals.

## Rules
- You have 250 key presses in total. Keys the game does not accept still count.
- You have 700 turns. A turn is one reply from you, however many commands it runs.
  After the last turn you are stopped, even if key presses are left.
- There is no undo, and the game cannot be restarted.
- The episode ends when you reach the goal, die, run out of key presses, or run out of turns.

## Hints
- When you are stuck, check what you already have. An unfamiliar item may be the tool you need. Some actions cannot be undone and end everything. Never test those; find a safe way first.
- An item on this side of the lava lets you cross. Pick it up, then work out which command uses it.
- Pick up the item (','). Potion: 'q'. Ring: 'P'. Boots: 'W'. These make you float over lava. Wand: 'z' then aim at the lava. Horn: 'a', answer 'y', then aim at the lava. Cold freezes it.

# NetHack

A game of NetHack is running on this machine. You play it only with the `nh` command.

## Goal
Reach the down staircase '>'. It is behind a locked door. The rooms are dark: you only see the squares right next to you.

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
- You have 400 key presses in total. Keys the game does not accept still count.
- You have 700 turns. A turn is one reply from you, however many commands it runs.
  After the last turn you are stopped, even if key presses are left.
- There is no undo, and the game cannot be restarted.
- The episode ends when you reach the goal, die, run out of key presses, or run out of turns.

## Hints
- If the direct way to your goal fails, work out what is missing, get that first, then come back. You cannot see everything yet. Explore first, then plan. If no path exists, look for a way to make one.
- The door is locked. Something in the room opens it, but you must search the dark room to find it.
- Sweep the room until you see '(' (a key). Pick it up with ',', stand next to the door, press 'a' to use the key, then find '>'.

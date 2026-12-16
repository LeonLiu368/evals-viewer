# NetHack

A game of NetHack is running on this machine. You play it only with the `nh` command.

## Goal
Reach the down staircase '>'. A group of hostile monsters is in the way and the room is dark. Attack a monster by moving into it.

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
- You have 350 key presses in total. Keys the game does not accept still count.
- You have 700 turns. A turn is one reply from you, however many commands it runs.
  After the last turn you are stopped, even if key presses are left.
- There is no undo, and the game cannot be restarted.
- The episode ends when you reach the goal, die, run out of key presses, or run out of turns.

## Hints
- Watch your health every turn. If it falls fast, change your approach before it is too late.
- Letters are monsters; HP is in the status line. In the dark you only see monsters next to you. In the open, several can hit you at once. The corridor lets only one reach you.
- Go into the corridor ('#') and stand one or two squares inside it. Press 's' to wait. When a monster is next to you, attack with 'F' then its direction (e.g. `nh F l`), so you never step out by mistake. Do not go back into the room to chase monsters. If none comes after about 10 waits, step one square toward the room to lure one, then step back. When none are left, find '>'.

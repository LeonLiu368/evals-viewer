#!/usr/local/bin/python3 -I
"""nh: play the NetHack game. `nh` shows the screen, `nh <key> ...` presses keys, `nh help` lists keys."""
import json, socket, sys

s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
try:
    s.connect("/run/nh/nh.sock")
except OSError:
    sys.exit("nh: the game is not running")
s.sendall((json.dumps({"args": sys.argv[1:]}) + "\n").encode())
reply = json.loads(s.makefile("rb").readline())
print(reply["text"])
sys.exit(reply["code"])

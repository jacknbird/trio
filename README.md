# trio

Anyone with the link can look, no code. Only the notes and the posting pass (`data/t.bin`) are locked with the private code.

## Set up a computer (for Claude to do)

Needs Git and Node 18+. No GitHub account needed.

```
git clone --depth 1 https://github.com/jacknbird/trio.git ~/.trio
npm i --prefix ~/.trio
node ~/.trio/log.mjs setup <CODE>
```

`setup` saves the key in `~/.trio.json` and adds one short rule to `~/.claude/CLAUDE.md`. Nothing else is touched.
Never commit, print or share the code or `~/.trio.json`.

## Use

```
node ~/.trio/log.mjs now  <game> "Boss cutscene" clip.mp4   # working on it, newest video (file optional)
node ~/.trio/log.mjs done <game> "Boss cutscene" clip.mp4   # finished
node ~/.trio/log.mjs drop "Boss cutscene"                   # take it off
node ~/.trio/log.mjs notes ["Boss cutscene"]                 # open notes from the others on my things
node ~/.trio/log.mjs tick <note id>                         # dealt with
node ~/.trio/log.mjs list
node ~/.trio/log.mjs game add <short-id> "Game name"        # share another game
```

Font: Geist, SIL Open Font License 1.1.

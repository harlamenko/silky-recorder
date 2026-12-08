# Media assets

These are the default sounds used by the recorder. You can replace any of them
by pointing a scenario's `meta.music` / `meta.sfx` to your own files.

| File | What | Source / license |
|--|--|--|
| `music.mp3` | Background music bed (loops to any video length) | Royalty-free / "No Copyright" background track. Free for use. |
| `click.wav` | Mouse/trackpad click (a MacBook trackpad Force-Touch "tock") | Short functional UI sample. |
| `key.wav` | Keystroke ("thocky" mechanical switch) | Short functional UI sample. |

## About the SFX

`click.wav` and `key.wav` are very short (<0.2 s) functional interface sounds.
They ship as sensible defaults so the tool works out of the box.

If you are unsure about the provenance of any bundled sample or plan wide public
distribution, replace them with your own recordings or CC0/licensed UI sounds
(e.g. from freesound.org CC0), and update
`meta.sfx` in your scenario.

## Audio processing

The command-line recorder mixes these files with FFmpeg.
It does not capture browser or system audio.
Set `meta.music` or `meta.sfx` to `false` to disable either source.

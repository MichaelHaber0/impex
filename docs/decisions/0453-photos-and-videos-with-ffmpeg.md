# ADR-0453: Photos and videos with ffmpeg, inside a small server's memory

Status: accepted (2026-12-27). Real pictures and films were used by hand; the tests make their own.

1. **Photos** (`src/shared/photo.ts`) are changed by rule: crop, turn, flip, size, brightness, contrast, colour, warmth, black and white, blur, sharpen, words, two in one, file size.
   The tool says that it cannot remove or add things or people, so a model does not promise it. A photo comes out upright and keeps its colour profile.
2. **Memory decides the size.** The public service has 180 MB. An edit runs in the largest of three rooms that is free (longer side 4096, 1600 or 1200); the person
   is told when the result is smaller than the original for that reason.
3. **HEIC (E-2441).** ffmpeg 6.1, which Ubuntu 24.04 ships, does not open an iPhone's photo: it is a grid of HEVC tiles. `heic.ts` takes the tiles out of the
   file and hands ffmpeg a film of them. The same path serves every picture sent to a vision model.
4. **A video** (`src/shared/video.ts`) becomes one picture of up to 12 moments, evenly spread, and its sound goes to the speech engine (5 minutes). The model and the person are told that
   nothing between the moments was seen. What is said in it is somebody's words, like a file's text.
5. A photo can be changed where no free model that sees is awake: the work needs none.

## Limits
MP4 and MOV only. The public number takes files up to 10 MB and photos up to 4 MB, as before; now six photos in one message, of which the model looks at two.

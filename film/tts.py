"""Narration: one neural-voice clip per scene, with word timings for captions.

    python -P film/tts.py        (from parametric_planner/)

Writes film/build/vo_<id>.wav (48 kHz mono) and film/build/timeline.json
(scene start/end, voice offset, words with times). Uses Microsoft's online
neural voices through edge-tts.
"""
import asyncio
import json
import os
import subprocess
import wave

import edge_tts
import imageio_ffmpeg

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, "build")
FF = imageio_ffmpeg.get_ffmpeg_exe()


async def speak(text, voice, rate, pitch, mp3):
    com = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, boundary="WordBoundary")
    words = []
    with open(mp3, "wb") as f:
        async for chunk in com.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                words.append({"w": chunk["text"], "t": chunk["offset"] / 1e7, "d": chunk["duration"] / 1e7})
    return words


def main():
    os.makedirs(BUILD, exist_ok=True)
    spec = json.load(open(os.path.join(HERE, "script.json"), encoding="utf-8"))
    t = 0.0
    scenes = []
    for sc in spec["scenes"]:
        mp3 = os.path.join(BUILD, "vo_%s.mp3" % sc["id"])
        wav = os.path.join(BUILD, "vo_%s.wav" % sc["id"])
        words = asyncio.run(speak(sc["text"], spec["voice"], spec["rate"], spec["pitch"], mp3))
        subprocess.run([FF, "-y", "-loglevel", "error", "-i", mp3, "-ar", "48000", "-ac", "1", wav], check=True)
        with wave.open(wav) as w:
            dur = w.getnframes() / w.getframerate()
        start = t
        vo = start + sc["lead"]
        end = vo + dur + sc["tail"]
        scenes.append({**sc, "start": round(start, 3), "vo": round(vo, 3), "voDur": round(dur, 3), "end": round(end, 3),
                       "words": [{**w, "t": round(vo + w["t"], 3)} for w in words]})
        print("%-8s %6.2f -> %6.2f  (voice %.2fs, %d words)" % (sc["id"], start, end, dur, len(words)))
        t = end
    json.dump({"duration": round(t, 3), "scenes": scenes}, open(os.path.join(BUILD, "timeline.json"), "w"), indent=1)
    print("total %.2fs" % t)


if __name__ == "__main__":
    main()

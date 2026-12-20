# Generates the background loops in apps/client/public/music with ACE-Step 1.5 (MIT; turbo DiT, no LM: fits 6 GB VRAM).
# Clone https://github.com/ace-step/ACE-Step-1.5, run `uv sync`, then from that folder: uv run python <this file> [track ...]
# Post-process each wav: trim the trailing silence, fade in/out, loudnorm I=-18, 96 kbps mp3 (see commit message).
import os
import sys

from acestep.handler import AceStepHandler
from acestep.inference import GenerationConfig, GenerationParams, generate_music

ROOT = os.getcwd()
OUT = os.path.join(ROOT, "out")
STRUCTURE = "[Intro - soft]\n\n[Instrumental - main theme]\n\n[Instrumental - variation]\n\n[Instrumental - main theme]\n\n[Outro - gentle]"
POLISH = ", melodic and memorable, pleasant to listen to for a long time, polished studio production"

TRACKS = {
    # lobby/anatolia/archipelago: picked by ear from three candidates each (second pass); space is from the first pass
    "lobby": dict(
        caption="gentle orchestral pastoral instrumental, pizzicato strings, warm clarinet melody, harp, light woodwinds, whimsical and friendly, storybook adventure" + POLISH,
        bpm=100, keyscale="D Major", seed=5103, lyrics=STRUCTURE,
    ),
    "anatolia": dict(
        caption="cinematic Middle Eastern instrumental, expressive oud melody, warm string ensemble, soft darbuka groove, ney flute counter-melody, majestic and beautiful, silk road journey" + POLISH,
        bpm=92, keyscale="D Minor", seed=6101, lyrics=STRUCTURE,
    ),
    "archipelago": dict(
        caption="cinematic adventure orchestral instrumental, sweeping strings, french horn melody, light percussion, hopeful and grand, sailing the open sea" + POLISH,
        bpm=100, keyscale="C Major", seed=7102, lyrics=STRUCTURE,
    ),
    "space": dict(
        caption="calm ambient space instrumental, warm analog synth pads, soft arpeggiator, gentle pulse, airy and hopeful, cosmic exploration, unobtrusive background music for a strategy game",
        bpm=88, keyscale="A Minor", seed=4404,
    ),
}


def main() -> None:
    names = sys.argv[1:] or list(TRACKS)
    os.makedirs(OUT, exist_ok=True)
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(
        project_root=os.getcwd(),
        config_path="acestep-v15-turbo",
        device="cuda",
        offload_to_cpu=True,
        quantization="int8_weight_only",
    )
    print(msg)
    if not ok:
        sys.exit(1)
    for name in names:
        t = TRACKS[name]
        params = GenerationParams(
            caption=t["caption"], lyrics=t.get("lyrics", "[Instrumental]"), instrumental=True,
            bpm=t["bpm"], keyscale=t["keyscale"], timesignature="4", duration=95,
            inference_steps=8, shift=3.0, seed=t["seed"], thinking=False,
            use_cot_metas=False, use_cot_caption=False, use_cot_language=False,
        )
        config = GenerationConfig(batch_size=1, use_random_seed=False, seeds=[t["seed"]], audio_format="wav")
        res = generate_music(dit, None, params, config, save_dir=os.path.join(OUT, name))
        print(name, "ok" if res.success else f"FAILED: {res.error}", [a.get("path") for a in res.audios] if res.success else "")


if __name__ == "__main__":
    main()

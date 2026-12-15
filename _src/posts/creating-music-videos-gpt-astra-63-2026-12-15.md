---
post_type: "article" 
title: "Creating Music Videos with GPT 6.3 Astra"
description: "Using GPT 6.3 Astra and GitHub Copilot to create an animated music video for Flying Lotus' Heroes"
published_date: "2026-12-15 14:44 -05:00"
tags: ["ai","gpt","astra","music","video","threejs","3d","animation"]
---

Since the first time I heard the song Heroes by Flying Lotus, the opening track of his [Flamagra album](https://flyinglotus.bandcamp.com/album/flamagra), it evoked many images in my mind. The opening feels like the void before creation, the middle part feels like being shot out of a cannon and flying through the cosmos, and towards the end, the chaos peacefully settles.

However, I wasn't an artist and I knew nothing about video production or 3D animation. To this day, I still don't.

I've known for a while that AI models have been getting better at these tasks especially when paired with tools built for purpose. It wasn't until the most recent release of GPT Astra 6.3 though that I decided to try for myself.

For an MVP, I wanted to try and potentially fail as quickly as possible so instead I opted for using [three.js](https://threejs.org/). The reasoning there was, I could quickly sketch something out and render it in the ChatGPT web interface with minimal dependencies or external software requirements. 

## The workflow

I won't go into great detail because most of the work was done by a combination of ChatGPT and GitHub Copilot backed by the GPT 6.3 Astra model. Most of the work in ChatGPT was exploratory and experimental and once I liked the general direction, I handed off work to GitHub Copilot for additional revisions and final composition. 

The high-level workflow went something like this:

### ChatGPT

#### Ideation (GPT 6 Luna)

1. Run a web search to find analyses of the composition, song structure and lyrics.
1. Pair analysis with my own observations and interpretations of the song (i.e. the void, big bang, creation, entropy, chaos, consciousness, birth, cosmos).

#### MVP (GPT 6.3 Astra)

1. Generate first version as a standalone HTML file and render it inside the ChatGPT web interface
1. Iterate on it
1. Package handoff artifact and compose handoff prompt for AI Coding Assistant

### GitHub Copilot App (GPT 6.3 Astra)

1. Provide handoff artifact, handoff prompt, and MP3 audio file
1. Compose the video production pipeline:
    - Animation and visual changes authored with JavaScript, Three.js, and custom WebGL shaders
    - Python script performed audio analysis to identify and map key moments to the animation
    - Rendered audio-synced proofs, inspected them using Playwright, and refined them.
    - Stitched together original audio recording with the video to generate the final cut using FFmpeg.

## The final cut

The overall process took about an hour from beginning to end and outside of light steering and minor suggestions provided via prompts, the model and Copilot did the entire workflow composition and video production. 

The final result was the following:

:::media
- url: "https://cdn.lqdev.tech/files/videos/heroes-video-silent.mp4"
  alt: "Flying Lotus Heros Music Video"
  mediaType: "video"
  aspectRatio: "landscape"
  caption: "a visual study of love as the fundamental force of creation. From a fleeting heart formed by particles, the universe unfolds into galaxies, life, and consciousness. In the end, the same light that ignited the cosmos rests in the palm of a newborn, suggesting that the power to create exists within each of us."
:::media

For copyright reasons, I'm not including the audio, but the video is intended to be paired with this audio.

[![Flying Lotus Heroes Flamagra](http://img.youtube.com/vi/LdE4YSv6MiU/0.jpg)](https://www.youtube.com/watch?v=LdE4YSv6MiU "Flying Lotus Heroes Flamagra")

## Conclusions

Overall, I'm generally pleased with the end result. From a token perspective it wasn't as expensive as I expected and the final output was fairly close to what I had in mind. That said, just because it was "easy" for me, doesn't mean it's effortless. The whole process reinforced how much work goes into learning and building mastery of these tools and then pairing that with their creativity to produce awe-inspiring work. In my case, I leveraged AI to help me use the tools, but I only scratched the surface. I suspect an expert with domain knowledge would be able to create something infinitely better. 
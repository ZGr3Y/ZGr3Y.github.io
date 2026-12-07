# 3D Asset Attributions & Licenses

This project incorporates 3D models licensed under the Creative Commons Attribution 4.0 International ([CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)) license, sourced from Sketchfab. In compliance with Section 3(a) of the CC-BY-4.0 license, this document provides attribution, copyright notices, author designations, and links to the original materials.

---

## 1. The Hitchhiker's Guide to the Galaxy
- **Production Asset**: `public/models/the_hitchhikers_guide_to_the_galaxy.glb`
- **Original Title**: [The Hitchhiker's Guide to the Galaxy](https://sketchfab.com/3d-models/the-hitchhikers-guide-to-the-galaxy-03ff8b8ec77c41f1981011167622f837)
- **Author**: vslite ([https://sketchfab.com/vslite](https://sketchfab.com/vslite))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Applied Meshopt geometry compression with high-precision quantization and converted textures to 1024px WebP (quality 88).

---

## 2. The Matrix White Room
- **Production Asset**: `public/models/the_matrix_white_room.glb`
- **Original Title**: [The Matrix White Room](https://sketchfab.com/3d-models/the-matrix-white-room-063bcbf52b4e489e8920f6ff596238c5)
- **Author**: commonfactory ([https://sketchfab.com/commonfactory](https://sketchfab.com/commonfactory))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Applied Meshopt geometry compression with high-precision quantization and resized/converted textures to 1024px WebP (quality 85).

---

## 3. Hand (Human Hand)
- **Production Asset**: `public/models/hand.glb`
- **Original Title**: [Hand](https://sketchfab.com/3d-models/hand-046563449b144c67a2f8cc54bf86835b)
- **Author**: DJMaesen ([https://sketchfab.com/bumstrum](https://sketchfab.com/bumstrum))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Applied Meshopt geometry compression with high-precision quantization and converted textures to 2048px WebP (quality 88).

---

## 4. Robotic Hand
- **Production Asset**: `public/models/robotic_hand.glb`
- **Original Title**: [Robotic Hand](https://sketchfab.com/3d-models/robotic-hand-a1a352baccb243009687ad22a3e4364a)
- **Author**: Jackal04 ([https://sketchfab.com/Jackal04](https://sketchfab.com/Jackal04))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Pruned duplicate materials, applied Meshopt geometry compression, and compressed textures to 1024px WebP (quality 88).

---

## 5. Origami Unicorn from Blade Runner
- **Production Asset**: `public/models/origami_unicorn_from_blade_runner.glb`
- **Original Title**: [Origami Unicorn from Blade Runner](https://sketchfab.com/3d-models/origami-unicorn-from-blade-runner-db71fff4ce64433d975244ac95b807c2)
- **Author**: Glowbox 3D ([https://sketchfab.com/ra3id](https://sketchfab.com/ra3id))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Applied Meshopt geometry compression with high-precision quantization and converted textures to 2048px WebP (quality 88).

---

## 6. Portal 2 Wheatly Rig
- **Production Asset**: `public/models/portal_2_wheatly_rig.glb`
- **Original Title**: [Portal 2 Wheatly Rig](https://sketchfab.com/3d-models/portal-2-wheatly-rig-c0849dcda50b4b4293b53cbd48dd23ad)
- **Author**: NO DONT EAT ME CASEOH (Ferris wheel) ([https://sketchfab.com/NO.DONT.EAT.ME.CASEOH](https://sketchfab.com/NO.DONT.EAT.ME.CASEOH))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Pruned unused cinematic animation clips down to 3 required interactive clips (`core01_idle`, `sphere_idle_front`, `sphere_WideEye`), converted textures to 1024px WebP (quality 88), and kept geometry uncompressed to preserve skeletal skinning and stay under the 5 MB limit.

---

## 7. Rick's Ship from Rick and Morty
- **Production Asset**: `public/models/ricks_ship_from_rick_and_morty.glb`
- **Original Title**: [Rick's ship from Rick and Morty](https://sketchfab.com/3d-models/ricks-ship-from-rick-and-morty-71dce3dd627146e9a1e4776a490e786b)
- **Author**: Micheal-Holloway ([https://sketchfab.com/Micheal-Holloway](https://sketchfab.com/Micheal-Holloway))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Preserved KHR transmission material properties, applied Meshopt geometry compression, and compressed diffuse/emissive textures to 1024px WebP (quality 88).

---

## 8. Surveillance Room
- **Production Asset**: `public/models/surveillance_room.glb`
- **Original Title**: [Surveillance room](https://sketchfab.com/3d-models/surveillance-room-7fd56cd3917443a99966352beefd8304)
- **Author**: wa_rouk ([https://sketchfab.com/wa_rouk](https://sketchfab.com/wa_rouk))
- **License**: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **Modifications**: Skipped vertex/cable welding to preserve UV seams, applied high-precision texcoord quantization (15-bit) with Meshopt geometry compression, and compressed baked textures to WebP (4096x4096 floor, 2048x2048 hardware and cables, quality 90).

---

## 9. ASCII Portrait (Bio Hologram)
- **Production Assets**: `public/portrait/intro.webp`, `public/portrait/gaze.webp`, `public/portrait/manifest.json`
- **Source**: own footage of the site author, filmed for this portfolio. No third-party images, video or characters.
- **Processing**: `npm run portrait:build` (`scripts/build-ascii-portrait.mjs`), run entirely on the author's machine. The raw footage is not part of the repository.
- **Build tools**: Google MediaPipe Face Landmarker and Selfie Multiclass Segmenter models (Apache-2.0), used at build time only and not redistributed.

# 🧠 Hub General & Ideas VR/MR (Meta Quest 3)

Este repositorio (`mdp0223.github.io`) funciona como **lanzador principal** y **espacio general** para planificar nuevas ideas y prototipos WebXR.

## 🚀 Proyectos activos (en desarrollo)
- **🚦 La Lleca** (`la-lleca`) — Autos en la calle desde tu ventana/balcón (MR + VR + futura detección de autos reales).
- **🕊️ ¡Fuera palomas!** (`palomas`) — Palomas en MR y detección de palomas reales con visión por computadora.
- **🎯 Ventana Roja** (`ventana-roja`) — Francotirador en el balcón (MR + VR).
- **🌙 El inconsciente** (`sueno`) — Cuatro sueños interactivos en VR.

## 💡 Próximas ideas
- **🎪 Minijuegos estilo Kermés / Feria («Sacoa»):**
  - Reutilizar la física de lanzamiento validada con los tomates para prototipar juegos de puntería (tirar latas / peluchitos / blancos derribables y embocar pelotas en un aro de básquet en VR y MR).
- **🧱 Ordenar bloques / objetos en tu habitación (MR):**
  - Agarrar, rotar, apilar y acomodar bloques o muebles virtuales sobre el piso, escritorio y paredes reales de la pieza usando *passthrough* + detección de planos/hit-test del Quest 3.
  - Posible mecánica: rompecabezas de encastre espacial, construcción libre tipo LEGO en tu escritorio o "ordenar la pieza" con físicas.

## 📚 Referencias y bases open-source recomendadas
- **[meta-quest/webxr-first-steps](https://github.com/meta-quest/webxr-first-steps):** base oficial de Meta en Three.js con controles, sonido, vibración, deploy a GitHub Pages y emulador **IWER** para probar WebXR directo en Chrome de PC.
- **[meta-quest/webxr-showcases](https://github.com/meta-quest/webxr-showcases):** ejemplos oficiales MIT de MR (colocar, rotar y arrastrar objetos en tu habitación real) y VR.
- **[stemkoski/A-Frame-Examples](https://github.com/stemkoski/A-Frame-Examples)** y **[aframevr/a-painter](https://github.com/aframevr/a-painter):** referencias rápidas en A-Frame (raycasters, portales, pintura 3D).

## 🛠️ Flujo rápido de prueba local en Quest 3
1. Levantar servidor local (`npm run dev` en repos Vite, o `npx serve -l 5173` en estáticos).
2. Abrir túnel HTTPS: `cloudflared tunnel --url http://localhost:5173`
3. Abrir la URL `https://*.trycloudflare.com` en el navegador del Quest 3.

import { ARCHIVAL_SPINE_SWATCHES } from "@/lib/spine";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

/**
 * Extracts the closest archival clothbound swatch to a cover image's dominant color
 * using an offscreen 24x24 canvas. Falls back cleanly if CORS blocks pixel reads.
 */
export function extractClosestArchivalSwatch(
  imageUrl: string
): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !imageUrl) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          // Skip pure white/near-white margins so dominant artwork tone wins
          if (r > 238 && g > 238 && b > 238) continue;
          rSum += r;
          gSum += g;
          bSum += b;
          count++;
        }

        if (count === 0) return resolve(null);
        const avgR = rSum / count;
        const avgG = gSum / count;
        const avgB = bSum / count;

        let bestHex: string = ARCHIVAL_SPINE_SWATCHES[1].hex;
        let bestDist = Infinity;
        for (const swatch of ARCHIVAL_SPINE_SWATCHES) {
          const [sr, sg, sb] = hexToRgb(swatch.hex);
          const dist =
            (avgR - sr) ** 2 + (avgG - sg) ** 2 + (avgB - sb) ** 2;
          if (dist < bestDist) {
            bestDist = dist;
            bestHex = swatch.hex;
          }
        }
        resolve(bestHex);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  });
}

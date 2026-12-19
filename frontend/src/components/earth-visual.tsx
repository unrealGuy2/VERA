// Static, CSS-only Earth visual. It uses the existing equirectangular surface
// texture inside a circular "disc" and moves the background between scenes
// (Africa → West Africa → Nigeria → Plateau). No canvas and no WebGL are used,
// so the only WebGL context on the page belongs to the Mapbox map.

const sceneLabels = [
  "Africa",
  "West Africa",
  "Nigeria",
  "Plateau State · Du, Jos South",
] as const;

export function EarthVisual({ activeScene }: { activeScene: number }) {
  const scene = Math.min(sceneLabels.length - 1, Math.max(0, activeScene));

  return (
    <div
      aria-label="Earth surface view moving from Africa to West Africa, Nigeria and an approximate marker at the Du study center in Plateau State."
      className="earth-visual"
      data-scene={scene}
      role="img"
    >
      <div aria-hidden="true" className="earth-stage">
        <div className="earth-halo" />
        <div className="earth-disc">
          <div className="earth-surface" />
          <div className="earth-shade" />
          <div className="earth-study-marker">
            <span />
          </div>
        </div>
        <div className="earth-caption">{sceneLabels[scene]}</div>
      </div>
    </div>
  );
}

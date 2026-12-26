import { Banners, Foot, Top } from "@/components/Frame.tsx";
import { Observatory } from "@/components/Observatory.tsx";
import type { TerrainMeta } from "@/lib/client-data.ts";
import { getMeta, getPoints, optional } from "@/lib/server-data.ts";

export default function Home() {
  const terrain = optional<TerrainMeta>("terrain/meta.json");
  return (
    <>
      <div className="shell">
        <Banners />
        <Top current="/" />
        <Observatory meta={getMeta()} points={getPoints()} terrainBounds={terrain?.bounds ?? null} />
      </div>
      <Foot />
    </>
  );
}

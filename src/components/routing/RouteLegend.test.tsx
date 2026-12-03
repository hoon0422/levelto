import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RouteLegend } from "./RouteLegend";

describe("RouteLegend", () => {
  it("renders all 5 Slope guide tiers with matching SVG stroke colors, dash patterns, and % ranges", () => {
    const html = renderToStaticMarkup(<RouteLegend limitPct={8} />);

    expect(html).toContain("Slope guide");
    expect(html).toContain("Flat");
    expect(html).toContain("0–2%");
    expect(html).toContain("Gentle");
    expect(html).toContain("2–5%");
    expect(html).toContain("Steep");
    expect(html).toContain("5–8%");
    expect(html).toContain("Very steep");
    expect(html).toContain("8–10%");
    expect(html).toContain("Inaccessible");
    expect(html).toContain("10%+");

    // 5-tier SVG swatch strokes & dash patterns
    expect(html).toContain('stroke="#5654C4"');
    expect(html).toContain('stroke="#FFB700"');
    expect(html).toContain('stroke-dasharray="20 6"');
    expect(html).toContain('stroke="#FF8A2A"');
    expect(html).toContain('stroke-dasharray="12 6"');
    expect(html).toContain('stroke="#DB493B"');
    expect(html).toContain('stroke-dasharray="6 5"');
    expect(html).toContain('stroke-dasharray="3 4"');
  });

  it("handles walk mode conditional rows (Other route and Possible stairs on the route)", () => {
    const defaultWalk = renderToStaticMarkup(<RouteLegend limitPct={8} />);
    expect(defaultWalk).not.toContain("Your route");
    expect(defaultWalk).not.toContain("Other route");
    expect(defaultWalk).not.toContain("Possible stairs on the route");

    const comparingWithStairs = renderToStaticMarkup(
      <RouteLegend showYourRoute showStairs limitPct={8} />,
    );
    expect(comparingWithStairs).not.toContain("Your route");
    expect(comparingWithStairs).toContain("Other route");
    expect(comparingWithStairs).toContain("Possible stairs on the route");

    const singleNoStairs = renderToStaticMarkup(
      <RouteLegend showYourRoute={false} showStairs={false} limitPct={8} />,
    );
    expect(singleNoStairs).not.toContain("Your route");
    expect(singleNoStairs).not.toContain("Other route");
    expect(singleNoStairs).not.toContain("Possible stairs on the route");
  });

  it("renders hybrid mode divider, Transit solid teal swatch, and conditional Unverified walk / Possible stairs / Blocked walk", () => {
    const basicHybrid = renderToStaticMarkup(<RouteLegend mode="hybrid" limitPct={8} />);
    expect(basicHybrid).toContain('aria-label="Slope guide"');
    expect(basicHybrid).toContain("Limit 8%");
    expect(basicHybrid).toContain("Transit");
    expect(basicHybrid).toContain('stroke="#288CA3"');
    expect(basicHybrid).not.toContain("Your route");
    expect(basicHybrid).not.toContain("Other route");
    expect(basicHybrid).not.toContain("Unverified walk");
    expect(basicHybrid).not.toContain("Possible stairs");
    expect(basicHybrid).not.toContain("Blocked walk");

    const fullHybrid = renderToStaticMarkup(
      <RouteLegend mode="hybrid" limitPct={8} showUnverifiedWalk showStairs showBlocked />,
    );
    expect(fullHybrid).toContain("Transit");
    expect(fullHybrid).toContain("Unverified walk");
    expect(fullHybrid).toContain('stroke="#667085"');
    expect(fullHybrid).toContain('stroke-dasharray="6 4"');
    expect(fullHybrid).toContain("Possible stairs");
    expect(fullHybrid).toContain('stroke="#20202b"');
    expect(fullHybrid).toContain('stroke-dasharray="4 4"');
    expect(fullHybrid).toContain("Blocked walk");
  });

  it("positions desktop bottom-left and mobile top-left with an aria-expanded mobile toggle", () => {
    const collapsed = renderToStaticMarkup(<RouteLegend limitPct={8} />);
    expect(collapsed).toContain("top-3 left-3");
    expect(collapsed).toContain("md:top-auto md:bottom-6 md:left-6");
    expect(collapsed).toMatch(/<button[^>]*type="button"[^>]*aria-expanded="false"/);

    const controlsMatch = collapsed.match(/aria-controls="([^"]+)"/);
    expect(controlsMatch).not.toBeNull();
    const panelId = controlsMatch![1];
    expect(collapsed).toContain(`id="${panelId}"`);
    expect(collapsed).toContain("max-md:hidden");

    const expanded = renderToStaticMarkup(<RouteLegend limitPct={8} defaultMobileOpen />);
    expect(expanded).toMatch(/<button[^>]*type="button"[^>]*aria-expanded="true"/);
    expect(expanded).not.toContain("max-md:hidden");
  });
});

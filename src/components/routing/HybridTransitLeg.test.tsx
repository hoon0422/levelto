import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TransitLeg } from "@/lib/routing";
import {
  classifyVehicleType,
  pickAccessibleTextColor,
  selectEntranceHint,
  transitLineColors,
} from "@/lib/routing-client/hybridTransitView";
import { HybridTransitLeg } from "./HybridTransitLeg";
import { TRANSIT_BADGE_FALLBACK_BG, TRANSIT_COLOR } from "./slopeStyle";

function makeLeg(overrides: Partial<TransitLeg> = {}): TransitLeg {
  return {
    type: "transit",
    departureStop: {
      name: "Queen's Park Station",
      location: { lat: 43.6599, lng: -79.3905 },
      timeText: "7:52 AM",
    },
    arrivalStop: {
      name: "Museum Station",
      location: { lat: 43.667, lng: -79.3935 },
      timeText: "8:07 AM",
    },
    line: {
      name: "Line 1 Yonge-University",
      shortName: "1",
      color: "#F0CC49",
      textColor: "#20202b",
      vehicleType: "SUBWAY",
      headsign: "Vaughan Metropolitan Centre",
    },
    stopCount: 2,
    distanceM: 1200,
    durationSec: 600,
    points: [
      [43.6599, -79.3905],
      [43.667, -79.3935],
    ],
    accessibility: "accessible",
    ...overrides,
  };
}

describe("HybridTransitLeg", () => {
  it("classifies vehicle types and applies TRANSIT_COLOR timeline with line badge color fallbacks", () => {
    expect(classifyVehicleType("BUS")).toBe("bus");
    expect(classifyVehicleType("tram")).toBe("tram");
    expect(classifyVehicleType("LIGHT_RAIL")).toBe("tram");
    expect(classifyVehicleType("STREETCAR")).toBe("tram");
    expect(classifyVehicleType("SUBWAY")).toBe("subway_rail");
    expect(classifyVehicleType("RAIL")).toBe("subway_rail");

    expect(transitLineColors({ color: undefined, textColor: "" })).toEqual({
      backgroundColor: TRANSIT_BADGE_FALLBACK_BG,
      textColor: "#ffffff",
    });
    expect(transitLineColors({ color: "#FCBC00", textColor: undefined })).toEqual({
      backgroundColor: "#FCBC00",
      textColor: "#20202b",
    });
    expect(pickAccessibleTextColor("#FCBC00")).toBe("#20202b");
    expect(pickAccessibleTextColor("#1F7488")).toBe("#ffffff");
    expect(pickAccessibleTextColor("not-a-hex")).toBe("#ffffff");

    const streetcarHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          line: {
            name: "Spadina",
            shortName: "510",
            color: "",
            vehicleType: "STREETCAR",
          },
          departureStop: { name: "Spadina Station", location: null },
          arrivalStop: { name: "King St West", location: null },
        })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );

    expect(streetcarHtml).toContain("lucide-tram-front");
    expect(streetcarHtml).toContain(`background-color:${TRANSIT_BADGE_FALLBACK_BG}`);
    expect(streetcarHtml).toContain("color:#ffffff");
    expect(streetcarHtml).toContain(`border-color:${TRANSIT_COLOR}`);
    expect(streetcarHtml).toContain(">510<");
    expect(streetcarHtml).toContain("Streetcar 510 Spadina");
    expect(streetcarHtml).toContain("Spadina Station");
    expect(streetcarHtml).toContain("King St West");
    expect(streetcarHtml).not.toContain("7:52 AM");

    const busHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          line: {
            name: "Bathurst",
            shortName: "7",
            color: "#D92D20",
            textColor: "#FFFFFF",
            vehicleType: "BUS",
          },
        })}
        legIndex={1}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(busHtml).toContain("lucide-bus");
    expect(busHtml).toContain("background-color:#D92D20;color:#FFFFFF");
    expect(busHtml).toContain(">7<");
    expect(busHtml).toContain("Bus 7 Bathurst");
    expect(busHtml).toContain("7:52 AM");
    expect(busHtml).toContain("8:07 AM");

    const subwayHtml = renderToStaticMarkup(
      <HybridTransitLeg leg={makeLeg()} legIndex={2} expanded={false} onToggleExpand={vi.fn()} />,
    );
    expect(subwayHtml).toContain("lucide-train-front");
    expect(subwayHtml).toContain("background-color:#F0CC49;color:#20202b");
    expect(subwayHtml).toContain(">Line 1<");
    expect(subwayHtml).toContain("Subway Line 1 Yonge-University");
  });

  it("omits intermediate stops toggle when undefined or empty, and toggles ordered stop list when present", () => {
    const undefinedStopsHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ stopCount: 1, intermediateStops: undefined })}
        legIndex={0}
        expanded={true}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(undefinedStopsHtml).toContain("1 stop · 10 min");
    expect(undefinedStopsHtml).not.toContain("aria-expanded");
    expect(undefinedStopsHtml).not.toContain("lucide-chevron-down");
    expect(undefinedStopsHtml).not.toContain("lucide-chevron-up");

    const emptyStopsHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ stopCount: 2, intermediateStops: [] })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(emptyStopsHtml).toContain("2 stops · 10 min");
    expect(emptyStopsHtml).not.toContain("aria-expanded");

    const stops = [
      { name: "Wellesley Station", location: { lat: 43.663, lng: -79.392 } },
      { name: "Bloor-Yonge Station", location: { lat: 43.6709, lng: -79.3857 } },
    ];
    const collapsedHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ stopCount: 3, intermediateStops: stops })}
        legIndex={2}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain('aria-controls="hybrid-transit-stops-2"');
    expect(collapsedHtml).toContain("min-h-6");
    expect(collapsedHtml).toContain("px-1.5");
    expect(collapsedHtml).toContain("py-0.5");
    expect(collapsedHtml).toContain("lucide-chevron-down");
    expect(collapsedHtml).not.toContain("Wellesley Station");

    const expandedHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ stopCount: 3, intermediateStops: stops })}
        legIndex={2}
        expanded={true}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('id="hybrid-transit-stops-2"');
    expect(expandedHtml).toContain("lucide-chevron-up");
    expect(expandedHtml.indexOf("Wellesley Station")).toBeGreaterThan(-1);
    expect(expandedHtml.indexOf("Bloor-Yonge Station")).toBeGreaterThan(
      expandedHtml.indexOf("Wellesley Station"),
    );
  });

  it("renders all 4 accessibility states and elevator outage alerts with fallback note when alerts are empty", () => {
    const accessibleHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ accessibility: "accessible" })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(accessibleHtml).toContain("Wheelchair accessible");

    const unknownHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ accessibility: "unknown" })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(unknownHtml).toContain("Station accessibility not verified");

    const notAccessibleHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ accessibility: "not_accessible" })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(notAccessibleHtml).toContain("Wheelchair inaccessible — station lacks step-free access");

    const outageWithAlertsHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          accessibility: "elevator_outage",
          elevatorAlerts: [
            {
              stationName: "Museum Station",
              headerText: "Museum: Elevator between concourse and platform out of service",
            },
            {
              stationName: "Queen's Park Station",
              headerText: "Queen's Park: Street-to-concourse elevator under maintenance",
            },
          ],
        })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(outageWithAlertsHtml).toContain("Elevator Outage");
    expect(outageWithAlertsHtml).toContain(
      "Museum: Elevator between concourse and platform out of service",
    );
    expect(outageWithAlertsHtml).toContain(
      "Queen&#x27;s Park: Street-to-concourse elevator under maintenance",
    );

    const outageWithoutAlertsHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          accessibility: "elevator_outage",
          elevatorAlerts: [],
        })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );
    expect(outageWithoutAlertsHtml).toContain("Elevator Outage");
    expect(outageWithoutAlertsHtml).toContain("Check TTC live elevator status before boarding");
  });

  it("enforces ADR-0004 honesty for Station Entrance hints on departure and arrival stops", () => {
    expect(selectEntranceHint(undefined)).toBeNull();
    expect(selectEntranceHint([])).toBeNull();

    expect(
      selectEntranceHint([
        {
          name: "North Stairs",
          location: { lat: 43.66, lng: -79.39 },
          wheelchairBoarding: "unknown",
        },
        {
          name: "University NW Elevator",
          location: { lat: 43.66, lng: -79.39 },
          wheelchairBoarding: "accessible",
        },
        {
          name: "College SE Elevator",
          location: { lat: 43.66, lng: -79.39 },
          wheelchairBoarding: "accessible",
        },
        {
          name: "Third Elevator",
          location: { lat: 43.66, lng: -79.39 },
          wheelchairBoarding: "accessible",
        },
      ]),
    ).toBe("Accessible entrance: University NW Elevator, College SE Elevator");

    const unverifiedHint = selectEntranceHint([
      {
        name: "Main Entrance",
        location: { lat: 43.667, lng: -79.393 },
        wheelchairBoarding: "unknown",
      },
      {
        name: "East Entrance",
        location: { lat: 43.667, lng: -79.394 },
        wheelchairBoarding: "not_accessible",
      },
      { name: "West Entrance", location: { lat: 43.667, lng: -79.395 } },
    ]);
    expect(unverifiedHint).toBe(
      "Nearest entrance: Main Entrance, East Entrance (accessibility unverified)",
    );
    expect(unverifiedHint?.toLowerCase()).not.toContain("elevator");

    const html = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          departureStop: {
            name: "Queen's Park Station",
            location: { lat: 43.6599, lng: -79.3905 },
            entrances: [
              {
                name: "University NW Elevator",
                location: { lat: 43.6599, lng: -79.3905 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          arrivalStop: {
            name: "Museum Station",
            location: { lat: 43.667, lng: -79.3935 },
            entrances: [
              {
                name: "Queen's Park West Entrance",
                location: { lat: 43.667, lng: -79.3935 },
                wheelchairBoarding: "unknown",
              },
            ],
          },
        })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );

    expect(html).toContain("Accessible entrance: University NW Elevator");
    expect(html).toContain(
      "Nearest entrance: Queen&#x27;s Park West Entrance (accessibility unverified)",
    );
  });

  it("renders boarding not_accessible warning directly beneath departureStop (before line badge and intermediate stops) and hides contradictory Accessible entrance hint", () => {
    const html = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          accessibility: "not_accessible",
          departureStop: {
            name: "College Station",
            location: { lat: 43.6614, lng: -79.3831 },
            timeText: "7:52 AM",
            accessibility: "not_accessible",
            entrances: [
              {
                name: "College Park Entrance",
                location: { lat: 43.6614, lng: -79.3831 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          arrivalStop: {
            name: "Bloor-Yonge Station",
            location: { lat: 43.6709, lng: -79.3857 },
            timeText: "7:56 AM",
            accessibility: "accessible",
            entrances: [
              {
                name: "Yonge Elevator",
                location: { lat: 43.6709, lng: -79.3857 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          intermediateStops: [
            { name: "Wellesley Station", location: { lat: 43.6654, lng: -79.3838 } },
          ],
        })}
        legIndex={0}
        expanded={true}
        onToggleExpand={vi.fn()}
      />,
    );

    const warning = "Wheelchair inaccessible — station lacks step-free access";
    const depIdx = html.indexOf("College Station");
    const warnIdx = html.indexOf(warning);
    const lineIdx = html.indexOf("Subway Line 1 Yonge-University");
    const wellesleyIdx = html.indexOf("Wellesley Station");
    const arrIdx = html.indexOf("Bloor-Yonge Station");

    expect(warnIdx).toBeGreaterThan(depIdx);
    expect(warnIdx).toBeLessThan(lineIdx);
    expect(lineIdx).toBeLessThan(wellesleyIdx);
    expect(wellesleyIdx).toBeLessThan(arrIdx);
    expect(html.indexOf(warning, warnIdx + 1)).toBe(-1);

    // Contradictory entrance hint suppressed on not_accessible boarding stop, kept on accessible arrival stop
    expect(html).not.toContain("Accessible entrance: College Park Entrance");
    expect(html).toContain("Accessible entrance: Yonge Elevator");
  });

  it("renders alighting-only and dual-stop not_accessible warnings beneath their respective stops and hides affected entrance hints", () => {
    const warning = "Wheelchair inaccessible — station lacks step-free access";
    const alightingOnlyHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          accessibility: "not_accessible",
          departureStop: {
            name: "Queen's Park Station",
            location: { lat: 43.6599, lng: -79.3905 },
            timeText: "7:52 AM",
            accessibility: "accessible",
            entrances: [
              {
                name: "University NW Elevator",
                location: { lat: 43.6599, lng: -79.3905 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          arrivalStop: {
            name: "College Station",
            location: { lat: 43.6614, lng: -79.3831 },
            timeText: "7:55 AM",
            accessibility: "not_accessible",
            entrances: [
              {
                name: "College Entrance",
                location: { lat: 43.6614, lng: -79.3831 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          intermediateStops: [
            { name: "Wellesley Station", location: { lat: 43.6654, lng: -79.3838 } },
          ],
        })}
        legIndex={0}
        expanded={true}
        onToggleExpand={vi.fn()}
      />,
    );

    const arrIdx = alightingOnlyHtml.indexOf("College Station");
    const warnIdx = alightingOnlyHtml.indexOf(warning);
    const wellesleyIdx = alightingOnlyHtml.indexOf("Wellesley Station");
    expect(warnIdx).toBeGreaterThan(arrIdx);
    expect(wellesleyIdx).toBeLessThan(arrIdx);
    expect(alightingOnlyHtml.indexOf(warning, warnIdx + 1)).toBe(-1);
    expect(alightingOnlyHtml).toContain("Accessible entrance: University NW Elevator");
    expect(alightingOnlyHtml).not.toContain("Accessible entrance: College Entrance");

    const bothHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          accessibility: "not_accessible",
          departureStop: {
            name: "College Station",
            location: { lat: 43.6614, lng: -79.3831 },
            accessibility: "not_accessible",
            entrances: [
              {
                name: "College Entrance",
                location: { lat: 43.6614, lng: -79.3831 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          arrivalStop: {
            name: "Museum Station",
            location: { lat: 43.667, lng: -79.3935 },
            accessibility: "not_accessible",
            entrances: [
              {
                name: "Museum Entrance",
                location: { lat: 43.667, lng: -79.3935 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
        })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );

    const firstWarn = bothHtml.indexOf(warning);
    const secondWarn = bothHtml.indexOf(warning, firstWarn + 1);
    const lineIdx = bothHtml.indexOf("Subway Line 1 Yonge-University");
    const museumIdx = bothHtml.indexOf("Museum Station");
    expect(firstWarn).toBeGreaterThan(bothHtml.indexOf("College Station"));
    expect(firstWarn).toBeLessThan(lineIdx);
    expect(secondWarn).toBeGreaterThan(museumIdx);
    expect(bothHtml.indexOf(warning, secondWarn + 1)).toBe(-1);
    expect(bothHtml).not.toContain("Accessible entrance:");
  });

  it("renders stop-scoped elevator outages beneath affected stops with entrance hints intact, even alongside a not_accessible stop", () => {
    const html = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({
          accessibility: "not_accessible",
          departureStop: {
            name: "College Station",
            location: { lat: 43.6614, lng: -79.3831 },
            accessibility: "not_accessible",
            entrances: [
              {
                name: "College Entrance",
                location: { lat: 43.6614, lng: -79.3831 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          arrivalStop: {
            name: "Osgoode Station",
            location: { lat: 43.6508, lng: -79.3867 },
            accessibility: "elevator_outage",
            entrances: [
              {
                name: "Osgoode NW Elevator",
                location: { lat: 43.6508, lng: -79.3867 },
                wheelchairBoarding: "accessible",
              },
            ],
            elevatorAlerts: [
              {
                stationName: "Osgoode Station",
                headerText: "Osgoode: Street-to-concourse elevator out of service",
              },
            ],
          },
        })}
        legIndex={0}
        expanded={false}
        onToggleExpand={vi.fn()}
      />,
    );

    const depWarnIdx = html.indexOf("Wheelchair inaccessible — station lacks step-free access");
    const lineIdx = html.indexOf("Subway Line 1 Yonge-University");
    const arrStopIdx = html.indexOf("Osgoode Station");
    const outageIdx = html.indexOf("Elevator Outage");
    const alertIdx = html.indexOf("Osgoode: Street-to-concourse elevator out of service");

    expect(depWarnIdx).toBeGreaterThan(html.indexOf("College Station"));
    expect(depWarnIdx).toBeLessThan(lineIdx);
    expect(outageIdx).toBeGreaterThan(arrStopIdx);
    expect(alertIdx).toBeGreaterThan(outageIdx);
    expect(html).not.toContain("Accessible entrance: College Entrance");
    expect(html).toContain("Accessible entrance: Osgoode NW Elevator");
  });

  it("renders leg-level non-warning status lines above Show/Hide stops and expanded intermediate stops", () => {
    const stops = [
      { name: "Wellesley Station", location: { lat: 43.663, lng: -79.392 } },
      { name: "Bloor-Yonge Station", location: { lat: 43.6709, lng: -79.3857 } },
    ];

    const accessibleHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ accessibility: "accessible", intermediateStops: stops })}
        legIndex={0}
        expanded={true}
        onToggleExpand={vi.fn()}
      />,
    );
    const accStatusIdx = accessibleHtml.indexOf("Wheelchair accessible");
    const accToggleIdx = accessibleHtml.indexOf("Hide stops");
    const accWellesleyIdx = accessibleHtml.indexOf("Wellesley Station");
    expect(accStatusIdx).toBeGreaterThan(-1);
    expect(accStatusIdx).toBeLessThan(accToggleIdx);
    expect(accToggleIdx).toBeLessThan(accWellesleyIdx);

    const unknownHtml = renderToStaticMarkup(
      <HybridTransitLeg
        leg={makeLeg({ accessibility: "unknown", intermediateStops: stops })}
        legIndex={0}
        expanded={true}
        onToggleExpand={vi.fn()}
      />,
    );
    const unkStatusIdx = unknownHtml.indexOf("Station accessibility not verified");
    const unkToggleIdx = unknownHtml.indexOf("Hide stops");
    const unkWellesleyIdx = unknownHtml.indexOf("Wellesley Station");
    expect(unkStatusIdx).toBeGreaterThan(-1);
    expect(unkStatusIdx).toBeLessThan(unkToggleIdx);
    expect(unkToggleIdx).toBeLessThan(unkWellesleyIdx);
  });
});

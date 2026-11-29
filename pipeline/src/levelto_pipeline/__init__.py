"""Offline geospatial preprocessing package for LevelTO."""

from levelto_pipeline.build import build_tiles
from levelto_pipeline.graph.overrides import (
    OverrideAuditEntry,
    OverrideMatcher,
    OverridePatch,
    OverrideRule,
    load_overrides,
)
from levelto_pipeline.graph.sanity import SanityCheckEntry, SanityCheckReport
from levelto_pipeline.models import (
    TILE_LAT_DEG,
    TILE_LNG_DEG,
    BBox,
    BuildTilesResult,
    CallableElevationSampler,
    ElevationSampler,
    GraphEdge,
    GraphNode,
    GraphTile,
    RawCentrelineSegment,
    RawDatasetBundle,
    RawOsmWay,
    RawPedestrianSegment,
    RawTrafficSignal,
    SidewalkType,
    TileIndex,
    TileIndexEntry,
)

__version__ = "0.1.0"

__all__ = [
    "BBox",
    "BuildTilesResult",
    "CallableElevationSampler",
    "ElevationSampler",
    "GraphEdge",
    "GraphNode",
    "GraphTile",
    "OverrideAuditEntry",
    "OverrideMatcher",
    "OverridePatch",
    "OverrideRule",
    "RawCentrelineSegment",
    "RawDatasetBundle",
    "RawOsmWay",
    "RawPedestrianSegment",
    "RawTrafficSignal",
    "SanityCheckEntry",
    "SanityCheckReport",
    "SidewalkType",
    "TILE_LAT_DEG",
    "TILE_LNG_DEG",
    "TileIndex",
    "TileIndexEntry",
    "__version__",
    "build_tiles",
    "load_overrides",
]

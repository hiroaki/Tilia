const ROUTE_REASONS = {
  missing: "The routing service did not provide instructions.",
  empty: "The routing service returned no instructions.",
  invalid: "The routing service returned invalid instructions.",
};

export function importTypes(result, candidate) {
  return [
    { key: "waypoints", label: "Waypoints", available: !!candidate && result.points.length > 0 },
    { key: "routes", label: "Routes", available: candidate?.instructions.status === "available",
      reason: ROUTE_REASONS[candidate?.instructions.status] },
    { key: "tracks", label: "Tracks", available: !!candidate },
  ];
}

export function diagnosticMessage(diagnostic) {
  const responseRouteNumber = diagnostic.sourceIndex + 1;
  const point = diagnostic.index + 1;
  switch (diagnostic.code) {
    case "no_routes": return "No route candidates were returned.";
    case "invalid_geometry": return `Route ${responseRouteNumber} in the service response was skipped because its geometry is invalid.`;
    case "invalid_geometry_coordinate": return `Route ${responseRouteNumber} in the service response was skipped because geometry point ${point} is invalid.`;
    case "invalid_snapped_waypoints": return "The routing service returned an invalid set of snapped waypoints.";
    case "invalid_snapped_waypoint_coordinate": return `Snapped waypoint ${point} is invalid. Snapped waypoints were omitted.`;
    case "invalid_instructions": return "The instructions could not be used.";
    case "invalid_instruction_coordinate": return `Instruction ${point} has an invalid location. Instructions were omitted.`;
    case "invalid_instruction_attribute": return `Instruction ${point} has an invalid ${diagnostic.field.replaceAll("_", " ")}.`;
    case "invalid_route_attribute": return `The route has an invalid ${diagnostic.field.replaceAll("_", " ")}.`;
    case "invalid_elevation": return `Point ${point} in ${diagnostic.field.replaceAll("_", " ")} has an invalid elevation.`;
    default: return "Some route data could not be used.";
  }
}

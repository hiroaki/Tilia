# Milestone (deprecated)

[日本語](README.ja.md)

**This plugin is deprecated. Use [x-distance-markers](../x-distance-markers/README.md) for new applications.**

`x-milestone` is the legacy cumulative-distance label plugin; it requires `tilia-gpx-domain`. It displays labels at vertices on visible GPX tracks. Unlike its successor, it does not strictly limit the number of marker candidates: very long tracks can generate enough markers to make the viewer unresponsive.

The legacy implementation remains in the repository for compatibility. When migrating, remove `x-milestone` from the application plugin list and add `x-distance-markers` instead, or remove the old plugin and install the replacement with the common runtime APIs. The replacement shows labels for the selected track, interpolates positions, and uses its own `spacing` and `maxMarkers` options to control spacing and limit the number of candidates. Do not pass legacy interval options to the replacement.

# PostGIS patches

The WASIX build applies `wasix-tiger-geocoder.patch` before generating
Tiger Geocoder's install and upgrade SQL. All targets share this payload.
On Windows MSVC, Wasmer 7.3 lacks nested exception handling. The host
routes every PostgreSQL error to the top-level recovery boundary, bypassing
PL/pgSQL exception handlers. macOS and Linux use nested recovery.

PostGIS 3.6.4 tries to detach `tiger_data` even when the schema is absent
or independently owned. The patch checks extension membership first so
legacy schemas are detached and user data survives `DROP EXTENSION`.
Upgrades also check for each existing `tiger.norm_addy` attribute before
adding it. Unexpected errors still propagate.

Remove the patch once the pinned upstream scripts avoid those exceptions
or the runtime reliably handles them on all supported hosts.

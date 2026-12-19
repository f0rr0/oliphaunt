# PostGIS patches

The WASIX build applies `wasix-tiger-geocoder.patch` before generating
Tiger Geocoder's install and upgrade SQL. Wasmer 7.2.1 can crash in
macOS ARM64 stack unwinding even for errors that PL/pgSQL catches.

PostGIS 3.6.4 tries to detach `tiger_data` even when the schema is absent
or independently owned. The patch checks extension membership first so
legacy schemas are detached and user data survives `DROP EXTENSION`.
Upgrades also check for each existing `tiger.norm_addy` attribute before
adding it. Unexpected errors still propagate.

Remove the patch once the pinned upstream scripts avoid those exceptions
or the runtime reliably handles them on all supported hosts.

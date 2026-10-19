#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script_path="$script_dir/$(basename "${BASH_SOURCE[0]}")"
. "$script_dir/common.sh"
. "$script_dir/../../../third-party/icu/tools/build.sh"
. "$script_dir/postgis-dependency-cache.sh"
repo_root="$(oliphaunt_resolve_repo_root "$script_dir")"
. "$repo_root/tools/packaging/apple/archives.sh"
. "$repo_root/tools/dev/acquisition.sh"
. "$repo_root/src/third-party/postgres/fetch-source.sh"
macos_deployment_target="${MACOSX_DEPLOYMENT_TARGET:-11.0}"
case "$macos_deployment_target" in
  ""|*[!0-9.]*)
    echo "MACOSX_DEPLOYMENT_TARGET must be a numeric dotted version" >&2
    exit 2
    ;;
esac
export MACOSX_DEPLOYMENT_TARGET="$macos_deployment_target"
pg_version="18.6"
pg_sha256="555610c24d53e4316da5b7d3fc25c279d96856d5e0e23ee308c328c5fa881d9f"
pg_url="https://ftp.postgresql.org/pub/source/v${pg_version}/postgresql-${pg_version}.tar.bz2"
source_manifest="$repo_root/src/third-party/postgres/source.toml"
patch_dir="$repo_root"
patch_series_file="$repo_root/src/native/runtime/postgres/series"
work_root="${OLIPHAUNT_WORK_ROOT:-$repo_root/target/liboliphaunt-pg18}"
source_cache="$work_root/source"
tarball="$source_cache/postgresql-${pg_version}.tar.bz2"
build_dir="$work_root/postgresql-${pg_version}"
install_dir="$work_root/install"
out_dir="$work_root/out"
embedded_modules_dir="$out_dir/modules"
generation_stamp="$work_root/.oliphaunt-macos-generation.sha256"
postgis_dependency_log="$work_root/postgis-native-dependencies.log"
liboliphaunt_build_stamp="$out_dir/liboliphaunt.dylib.inputs.sha256"
extension_build_stamp="$out_dir/native-extension-artifacts.sha256"
embedded_dict_snowball_build_stamp="$out_dir/dict_snowball.dylib.inputs.sha256"
embedded_plpgsql_build_stamp="$out_dir/plpgsql.dylib.inputs.sha256"
postgres_runtime_stamp="$install_dir/.oliphaunt-postgres-runtime.sha256"
macos_module_nm_audit="$repo_root/src/native/runtime/tools/audit-macos-module-nm.awk"
macos_provider_collision_audit="$repo_root/src/native/runtime/tools/audit-macos-provider-collisions.awk"
liboliphaunt_sources=(
  "$repo_root/src/native/runtime/src/liboliphaunt_native.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_error.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_runtime.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_protocol.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_config.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_process.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_trace.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_fs.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_backup_state.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_archive.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_archive_tar.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_static_extensions.c"
  "$repo_root/src/native/runtime/src/liboliphaunt_builtin_extensions.c"
)
liboliphaunt_objects=()
lib_out="$out_dir/liboliphaunt.dylib"
objects_rsp="$out_dir/liboliphaunt_objects.rsp"
build_stamp="$build_dir/.liboliphaunt-build.sha256"
script_mode="${1:-build}"
icu_source_dir="$(oliphaunt_icu_source_dir "$repo_root")"
icu_native_build_dir="$work_root/icu-native"
icu_build_dir="$work_root/icu-macos-build"
icu_prefix="$work_root/icu-macos"
icu_data_dir="$work_root/icu/share/icu"
icu_cflags="$(oliphaunt_icu_cflags "$icu_prefix")"
icu_static_libs="$(oliphaunt_icu_static_libs "$icu_prefix")"
icu_cpp_libs="-lc++"
icu_libs="$icu_static_libs $icu_cpp_libs"

contrib_extensions=(
  amcheck
  auto_explain
  bloom
  btree_gin
  btree_gist
  citext
  cube
  dict_int
  dict_xsyn
  earthdistance
  file_fdw
  fuzzystrmatch
  hstore
  intarray
  isn
  lo
  ltree
  pageinspect
  pg_buffercache
  pg_freespacemap
  pgcrypto
  uuid-ossp
  pg_surgery
  pg_trgm
  pg_visibility
  pg_walinspect
  seg
  tablefunc
  tcn
  tsm_system_rows
  tsm_system_time
  unaccent
)

external_extensions=(
  pg_ivm
  pg_hashids
  pg_uuidv7
  pgtap
  pgvector
  pg_textsearch
  postgis
)

required_extension_controls=(
  amcheck
  bloom
  btree_gin
  btree_gist
  citext
  cube
  dict_int
  dict_xsyn
  earthdistance
  file_fdw
  fuzzystrmatch
  hstore
  intarray
  isn
  lo
  ltree
  pageinspect
  pg_buffercache
  pg_freespacemap
  pg_hashids
  pg_ivm
  pgcrypto
  postgis
  postgis_raster
  postgis_topology
  postgis_tiger_geocoder
  pg_surgery
  pg_textsearch
  pg_trgm
  pg_uuidv7
  pg_visibility
  pg_walinspect
  pgtap
  seg
  tablefunc
  tcn
  tsm_system_rows
  tsm_system_time
  unaccent
  uuid-ossp
  vector
)

required_extension_modules=(
  _int
  amcheck
  auto_explain
  bloom
  btree_gin
  btree_gist
  citext
  cube
  dict_int
  dict_xsyn
  earthdistance
  file_fdw
  fuzzystrmatch
  hstore
  isn
  lo
  ltree
  pageinspect
  pg_buffercache
  pg_freespacemap
  pg_hashids
  pg_ivm
  pgcrypto
  postgis-3
  postgis_raster-3
  postgis_topology-3
  pg_surgery
  pg_textsearch
  pg_trgm
  pg_uuidv7
  pg_visibility
  pg_walinspect
  seg
  tablefunc
  tcn
  tsm_system_rows
  tsm_system_time
  unaccent
  uuid-ossp
  vector
)

native_extension_filter_fail() {
  echo "build-postgres18-macos.sh: $*" >&2
  exit 1
}

native_extensions_include_postgis() {
  local extension
  for extension in "${external_extensions[@]}"; do
    [ "$extension" != "postgis" ] || return 0
  done
  return 1
}

native_extension_has_control_artifacts() {
  case "$1" in
    auto_explain) return 1 ;;
    *) return 0 ;;
  esac
}

filter_native_extension_selection() {
  local raw="${OLIPHAUNT_NATIVE_EXTENSION_SQL_NAMES:-${OLIPHAUNT_EXTENSION_SQL_NAMES:-}}"
  [ -n "$raw" ] || return 0

  local contrib_plan="$repo_root/src/extensions/generated/contrib-build.tsv"
  local pgxs_plan="$repo_root/src/extensions/generated/pgxs-build.tsv"
  local -a selected_contrib=()
  local -a selected_external=()
  local -a selected_controls=()
  local -a selected_modules=()
  local sql contrib_dir external_id module_file module_stem

  while IFS= read -r sql; do
    sql="$(printf '%s' "$sql" | xargs)"
    [ -n "$sql" ] || continue
    if native_extension_has_control_artifacts "$sql"; then
      selected_controls+=("$sql")
    fi

    contrib_dir="$(awk -F '\t' -v sql="$sql" 'NR > 1 && $2 == sql { print $3; found = 1; exit } END { exit found ? 0 : 1 }' "$contrib_plan" || true)"
    if [ -n "$contrib_dir" ]; then
      selected_contrib+=("$contrib_dir")
      module_file="$(awk -F '\t' -v sql="$sql" 'NR > 1 && $2 == sql { print $4; found = 1; exit } END { exit found ? 0 : 1 }' "$contrib_plan" || true)"
    else
      case "$sql" in
        postgis)
          selected_external+=(postgis)
          module_file="postgis-3.so"
          selected_controls+=(postgis_raster postgis_topology postgis_tiger_geocoder)
          selected_modules+=(postgis_raster-3 postgis_topology-3)
          ;;
        *)
          external_id="$(awk -F '\t' -v sql="$sql" 'NR > 1 && $2 == sql { print $1; found = 1; exit } END { exit found ? 0 : 1 }' "$pgxs_plan" || true)"
          [ -n "$external_id" ] || native_extension_filter_fail "unknown native extension selection: $sql"
          selected_external+=("$external_id")
          module_file="$(awk -F '\t' -v sql="$sql" 'NR > 1 && $2 == sql { print $4; found = 1; exit } END { exit found ? 0 : 1 }' "$pgxs_plan" || true)"
          ;;
      esac
    fi

    if [ -n "$module_file" ] && [ "$module_file" != "-" ]; then
      module_stem="${module_file%.*}"
      selected_modules+=("$module_stem")
    fi
  done < <(printf '%s\n' "$raw" | tr ',' '\n')

  [ "${#selected_controls[@]}" -gt 0 ] ||
    [ "${#selected_modules[@]}" -gt 0 ] ||
    native_extension_filter_fail "OLIPHAUNT_NATIVE_EXTENSION_SQL_NAMES did not select any extensions"
  contrib_extensions=()
  external_extensions=()
  required_extension_controls=()
  required_extension_modules=()
  if [ "${#selected_contrib[@]}" -gt 0 ]; then
    contrib_extensions=("${selected_contrib[@]}")
  fi
  if [ "${#selected_external[@]}" -gt 0 ]; then
    external_extensions=("${selected_external[@]}")
  fi
  if [ "${#selected_controls[@]}" -gt 0 ]; then
    required_extension_controls=("${selected_controls[@]}")
  fi
  if [ "${#selected_modules[@]}" -gt 0 ]; then
    required_extension_modules=("${selected_modules[@]}")
  fi
}

filter_native_extension_selection

if [ "$script_mode" = "--print-required-extension-artifacts" ]; then
  for extension in "${required_extension_controls[@]}"; do
    printf 'control:%s\n' "$extension"
  done
  for module in "${required_extension_modules[@]}"; do
    printf 'module:%s\n' "$module"
  done
  exit 0
fi

verify_source_manifest() {
  grep -q "version = \"$pg_version\"" "$source_manifest" &&
    grep -q "url = \"$pg_url\"" "$source_manifest" &&
    grep -q "sha256 = \"$pg_sha256\"" "$source_manifest"
}

patch_series() {
  sed '/^#/d; /^[[:space:]]*$/d' "$patch_series_file"
}

patch_series_hash() {
  (
    export LC_ALL=C
    local patch
    while IFS= read -r patch_name; do
      patch="$patch_dir/$patch_name"
      printf '%s %s\n' "$(basename "$patch")" "$(shasum -a 256 "$patch" | awk '{print $1}')"
    done < <(patch_series)
  ) | shasum -a 256 | awk '{print $1}'
}

native_command_identity() {
  local role="$1"
  local command_line="$2"
  local command_name="${command_line%% *}"
  local resolved
  resolved="$(command -v "$command_name" 2>/dev/null || true)"
  printf '%s.command=%s\n' "$role" "$command_line"
  if [ -z "$resolved" ]; then
    printf '%s.state=missing\n' "$role"
    return 0
  fi
  printf '%s.path=%s\n' "$role" "$resolved"
  if [ -f "$resolved" ]; then
    printf '%s.binary=%s\n' "$role" "$(shasum -a 256 "$resolved" | awk '{print $1}')"
  fi
}

native_brew_prefix() {
  local formula="$1"
  local candidate
  if command -v brew >/dev/null 2>&1; then
    candidate="$(brew --prefix "$formula" 2>/dev/null || true)"
    if [ -n "$candidate" ] && [ -d "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  fi
  return 1
}

native_openssl_prefix() {
  local candidate
  for candidate in \
    "${OLIPHAUNT_OPENSSL_PREFIX:-}" \
    "${OPENSSL_PREFIX:-}" \
    /opt/homebrew/opt/openssl@3 \
    /usr/local/opt/openssl@3 \
    /opt/homebrew/opt/openssl \
    /usr/local/opt/openssl
  do
    [ -n "$candidate" ] || continue
    if [ -f "$candidate/include/openssl/evp.h" ] &&
      { [ -f "$candidate/lib/libcrypto.a" ] || [ -f "$candidate/lib/libcrypto.dylib" ]; }; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  if command -v brew >/dev/null 2>&1; then
    for candidate in "$(brew --prefix openssl@3 2>/dev/null || true)" "$(brew --prefix openssl 2>/dev/null || true)"; do
      [ -n "$candidate" ] || continue
      if [ -f "$candidate/include/openssl/evp.h" ] &&
        { [ -f "$candidate/lib/libcrypto.a" ] || [ -f "$candidate/lib/libcrypto.dylib" ]; }; then
        printf '%s\n' "$candidate"
        return 0
      fi
    done
  fi
  echo "pgcrypto requires OpenSSL headers and libcrypto; set OLIPHAUNT_OPENSSL_PREFIX to a prefix containing include/openssl/evp.h and lib/libcrypto.{a,dylib}" >&2
  return 1
}

native_dependency_prefix() {
  local env_var="$1"
  local formula="$2"
  shift 2
  local override="${!env_var:-}"
  local candidate
  for candidate in "$override" "$@"; do
    [ -n "$candidate" ] || continue
    if [ -d "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  if native_brew_prefix "$formula"; then
    return 0
  fi
  return 1
}

native_dependency_tool() {
  local env_var="$1"
  local tool="$2"
  local formula="$3"
  shift 3
  local override="${!env_var:-}"
  local candidate
  if [ -n "$override" ] && [ -x "$override" ]; then
    printf '%s\n' "$override"
    return 0
  fi
  if command -v "$tool" >/dev/null 2>&1; then
    command -v "$tool"
    return 0
  fi
  for candidate in "$@"; do
    [ -n "$candidate" ] || continue
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  candidate="$(native_brew_prefix "$formula" || true)"
  if [ -n "$candidate" ] && [ -x "$candidate/bin/$tool" ]; then
    printf '%s\n' "$candidate/bin/$tool"
    return 0
  fi
  return 1
}

native_postgis_bison_version_major() {
  local tool="$1"
  "$tool" --version 2>/dev/null | awk '
    NR == 1 {
      for (field_index = 1; field_index <= NF; field_index += 1) {
        if ($field_index ~ /^[0-9]+([.][0-9]+)*$/) {
          split($field_index, version, ".")
          print version[1]
          exit
        }
      }
    }
  '
}

native_postgis_find_modern_bison() {
  local candidate
  local resolved
  local major
  local brew_prefix
  local -a candidates=()
  if [ -n "${OLIPHAUNT_BISON:-}" ]; then
    candidates+=("$OLIPHAUNT_BISON")
  fi
  if [ -n "${BISON:-}" ]; then
    candidates+=("$BISON")
  fi
  candidates+=(
    /opt/homebrew/opt/bison/bin/bison
    /usr/local/opt/bison/bin/bison
  )
  brew_prefix="$(native_brew_prefix bison || true)"
  if [ -n "$brew_prefix" ]; then
    candidates+=("$brew_prefix/bin/bison")
  fi
  candidates+=(bison)

  for candidate in "${candidates[@]}"; do
    [ -n "$candidate" ] || continue
    resolved=""
    if [ -x "$candidate" ]; then
      resolved="$candidate"
    elif command -v "$candidate" >/dev/null 2>&1; then
      resolved="$(command -v "$candidate")"
    fi
    [ -n "$resolved" ] || continue
    major="$(native_postgis_bison_version_major "$resolved")"
    if [ -n "$major" ] && [ "$major" -ge 3 ]; then
      printf '%s\n' "$resolved"
      return 0
    fi
  done

  return 1
}

native_dependency_tree_identity() {
  local label="$1"
  local root="$2"
  local resolved_root
  [ -d "$root" ] || {
    echo "native dependency identity root is missing: $root" >&2
    return 1
  }
  resolved_root="$(cd "$root" && pwd -P)"
  printf '%s.root=%s\n' "$label" "$resolved_root"
  local file relative
  while IFS= read -r file; do
    relative="${file#"$resolved_root"/}"
    printf '%s.file=%s\n' "$label" "$relative"
    printf '%s.sha256=%s\n' "$label" "$(shasum -a 256 "$file" | awk '{print $1}')"
  done < <(find "$resolved_root" -type f -print | LC_ALL=C sort)
}

native_dependency_library_identity() {
  local label="$1"
  local prefix="$2"
  local pattern="$3"
  local resolved_prefix
  resolved_prefix="$(cd "$prefix" && pwd -P)"
  local matched=0
  local file
  while IFS= read -r file; do
    matched=1
    printf '%s.file=%s\n' "$label" "${file#"$resolved_prefix"/}"
    printf '%s.sha256=%s\n' "$label" "$(shasum -a 256 "$file" | awk '{print $1}')"
  done < <(find "$resolved_prefix/lib" -maxdepth 1 -type f -name "$pattern" -print | LC_ALL=C sort)
  if [ "$matched" -eq 0 ]; then
    echo "native dependency library identity matched no files: $prefix/lib/$pattern" >&2
    return 1
  fi
}

native_contrib_extensions_include() {
  local wanted="$1"
  local extension
  for extension in "${contrib_extensions[@]}"; do
    [ "$extension" != "$wanted" ] || return 0
  done
  return 1
}

openssl_dependency_identity() {
  local prefix
  prefix="$(native_openssl_prefix)" || return 1
  printf 'openssl.prefix=%s\n' "$(cd "$prefix" && pwd -P)"
  native_dependency_tree_identity openssl.headers "$prefix/include/openssl" || return 1
  native_dependency_library_identity openssl.crypto "$prefix" 'libcrypto.*' || return 1
}

apple_toolchain_identity() {
  printf 'arch=%s\n' "$(uname -m)"
  printf 'os.version=%s\n' "$(sw_vers -productVersion)"
  printf 'os.build=%s\n' "$(sw_vers -buildVersion)"
  printf 'xcode=%s\n' "$(xcodebuild -version | tr '\n' ';')"
  printf 'sdk.path=%s\n' "$(xcrun --sdk macosx --show-sdk-path)"
  printf 'sdk.version=%s\n' "$(xcrun --sdk macosx --show-sdk-version)"
  printf 'sdk.build=%s\n' "$(xcrun --sdk macosx --show-sdk-build-version)"
  native_command_identity cc "$native_cc"
  native_command_identity cxx "$native_cxx"
  native_command_identity clang "$(xcrun --find clang)"
  native_command_identity linker "$(xcrun --find ld)"
}

exact_checkout_identity() {
  local label="$1"
  local checkout="$2"
  local status
  [ -d "$checkout" ] || {
    echo "extension source checkout is missing: $checkout" >&2
    return 1
  }
  git -C "$checkout" rev-parse --verify 'HEAD^{commit}' >/dev/null 2>&1 || {
    echo "extension source checkout is not an exact Git commit: $checkout" >&2
    return 1
  }
  status="$(git -C "$checkout" status --porcelain=v1 --untracked-files=all)"
  if [ -n "$status" ]; then
    echo "extension source checkout is dirty: $checkout" >&2
    return 1
  fi
  printf '%s.commit=%s\n' "$label" "$(git -C "$checkout" rev-parse --verify 'HEAD^{commit}')"
}

postgis_host_dependency_identity() {
  local bison_tool
  bison_tool="$(native_postgis_find_modern_bison)" || {
    echo "PostGIS requires GNU bison 3 or newer" >&2
    return 1
  }
  native_command_identity postgis_bison "$bison_tool"
  printf 'postgis.bison.version=%s\n' "$("$bison_tool" --version | sed -n '1p')"

  if [ "${OLIPHAUNT_POSTGIS_USE_PINNED_DEPS:-0}" = "1" ]; then
    printf 'postgis.dependency_mode=pinned\n'
    return 0
  fi

  local geos_config proj_prefix json_prefix
  geos_config="$(native_dependency_tool \
    OLIPHAUNT_GEOS_CONFIG \
    geos-config \
    geos \
    /opt/homebrew/opt/geos/bin/geos-config \
    /usr/local/opt/geos/bin/geos-config || true)"
  proj_prefix="$(native_dependency_prefix \
    OLIPHAUNT_PROJ_PREFIX \
    proj \
    /opt/homebrew/opt/proj \
    /usr/local/opt/proj || true)"
  json_prefix="$(native_dependency_prefix \
    OLIPHAUNT_JSONC_PREFIX \
    json-c \
    /opt/homebrew/opt/json-c \
    /usr/local/opt/json-c || true)"
  if [ -z "$geos_config" ] || [ -z "$proj_prefix" ] || [ -z "$json_prefix" ]; then
    printf 'postgis.dependency_mode=pinned-fallback\n'
    return 0
  fi

  local geos_prefix pkg_config xml2_config xml2_prefix
  geos_prefix="$("$geos_config" --prefix)" || return 1
  pkg_config="$(command -v pkg-config || true)"
  [ -n "$pkg_config" ] || {
    echo "PostGIS host dependency identity could not resolve pkg-config" >&2
    return 1
  }
  xml2_config="$(command -v xml2-config || true)"
  [ -n "$xml2_config" ] || {
    echo "PostGIS host dependency identity could not resolve xml2-config" >&2
    return 1
  }
  xml2_prefix="$("$xml2_config" --prefix)" || return 1

  printf 'postgis.dependency_mode=host\n'
  native_command_identity postgis_geos_config "$geos_config"
  native_command_identity postgis_pkg_config "$pkg_config"
  native_command_identity postgis_xml2_config "$xml2_config"
  printf 'postgis.pkg_config.version=%s\n' "$("$pkg_config" --version)"
  native_dependency_tree_identity postgis.geos.headers "$geos_prefix/include" || return 1
  native_dependency_library_identity postgis.geos.library "$geos_prefix" 'libgeos*' || return 1
  native_dependency_tree_identity postgis.proj.headers "$proj_prefix/include" || return 1
  native_dependency_library_identity postgis.proj.library "$proj_prefix" 'libproj.*' || return 1
  [ -f "$proj_prefix/share/proj/proj.db" ] || {
    echo "PostGIS PROJ identity is missing proj.db under $proj_prefix" >&2
    return 1
  }
  printf 'postgis.proj.data=%s\n' "$(shasum -a 256 "$proj_prefix/share/proj/proj.db" | awk '{print $1}')"
  native_dependency_tree_identity postgis.jsonc.headers "$json_prefix/include/json-c" || return 1
  native_dependency_library_identity postgis.jsonc.library "$json_prefix" 'libjson-c.*' || return 1
  native_dependency_tree_identity postgis.libxml2.headers "$xml2_prefix/include/libxml2" || return 1
  native_dependency_library_identity postgis.libxml2.library "$xml2_prefix" 'libxml2.*' || return 1
}

module_depends_on_liboliphaunt() {
  local module="$1"
  [ -f "$module" ] || return 1
  case "$(otool -L "$module" 2>/dev/null || true)" in
    *"@rpath/liboliphaunt.dylib"*) return 0 ;;
    *) return 1 ;;
  esac
}

module_has_postgres_symbols_bound_to_liboliphaunt() {
  local module="$1"
  nm -m "$module" 2>/dev/null |
    awk 'index($0, "(from liboliphaunt)") { found = 1 } END { exit found ? 0 : 1 }'
}

module_avoids_main_executable_bindings() {
  local module="$1"
  nm -m "$module" 2>/dev/null | awk -f "$macos_module_nm_audit"
}

liboliphaunt_artifact_ready() {
  [ -f "$lib_out" ] || return 1
  local symbols
  symbols="$(nm -gU "$lib_out" 2>/dev/null || true)"
  local symbol
  for symbol in \
    _oliphaunt_init \
    _oliphaunt_exec_protocol \
    _oliphaunt_exec_simple_query \
    _oliphaunt_exec_protocol_raw_stream \
    _oliphaunt_protocol_stream_token \
    _oliphaunt_feed_protocol_stream \
    _oliphaunt_exec_protocol_raw_stream_started_with_error \
    _oliphaunt_feed_protocol_stream_wait \
    _oliphaunt_exec_protocol_exchange_with_error \
    _oliphaunt_feed_protocol_exchange \
    _oliphaunt_finish_protocol_exchange \
    _oliphaunt_backup \
    _oliphaunt_restore \
    _oliphaunt_init_with_error \
    _oliphaunt_exec_protocol_with_error \
    _oliphaunt_exec_simple_query_with_error \
    _oliphaunt_exec_protocol_raw_stream_with_error \
    _oliphaunt_backup_with_error \
    _oliphaunt_backup_stream_with_error \
    _oliphaunt_restore_stream_with_error \
    _oliphaunt_restore_with_error \
    _oliphaunt_detach_with_error \
    _oliphaunt_cancel \
    _oliphaunt_detach \
    _oliphaunt_logical_generation \
    _oliphaunt_close_if_generation \
    _oliphaunt_close \
    _oliphaunt_register_static_extensions \
    _oliphaunt_copy_last_error \
    _oliphaunt_version \
    _oliphaunt_free_response \
    _oliphaunt_embedded_kill \
    _oliphaunt_embedded_raise \
    _oliphaunt_pg_hash_create \
    _oliphaunt_pg_hash_destroy \
    _oliphaunt_pg_hash_search
  do
    grep -Eq "[[:space:]]${symbol}$" <<< "$symbols" || return 1
  done
  for symbol in _hash_create _hash_destroy _hash_search; do
    if grep -Eq "[[:space:]]${symbol}$" <<< "$symbols"; then
      return 1
    fi
  done
  oliphaunt_icu_linked_symbols_ready "$symbols" || return 1
}

postgres_install_icu_ready() {
  [ -x "$install_dir/bin/pg_config" ] || return 1
  local configure_args
  configure_args="$("$install_dir/bin/pg_config" --configure 2>/dev/null || true)"
  case "$configure_args" in
    *"--with-icu"*) ;;
    *) return 1 ;;
  esac
  case "$configure_args" in
    *"U_STATIC_IMPLEMENTATION"*) ;;
    *) return 1 ;;
  esac
  [ -f "$install_dir/include/pg_config.h" ] || return 1
  grep -Eq '^#define USE_ICU 1\b' "$install_dir/include/pg_config.h" &&
    grep -q 'U_STATIC_IMPLEMENTATION' "$install_dir/include/pg_config.h"
}

hash_object_response_file_inputs() {
  [ -f "$objects_rsp" ] || return 1
  while IFS= read -r object; do
    [ -n "$object" ] || continue
    if [ ! -f "$object" ]; then
      echo "liboliphaunt link object is missing: $object" >&2
      return 1
    fi
    stat -f '%m %z %N' "$object"
  done < "$objects_rsp"
}

liboliphaunt_build_fingerprint() {
  {
    printf 'pg_version=%s\n' "$pg_version"
    printf 'cc=%s\n' "$CC"
    printf 'native_cflags=%s\n' "$native_cflags"
    printf 'build_hash=%s\n' "$desired_build_hash"
    printf 'install_name=%s\n' '@rpath/liboliphaunt.dylib'
    printf 'liboliphaunt_sources=%s\n' "${liboliphaunt_sources[*]}"
    shasum -a 256 "$repo_root/src/native/runtime/include/oliphaunt.h"
    shasum -a 256 "$repo_root/src/native/runtime/src/liboliphaunt_internal.h"
    local source
    for source in "${liboliphaunt_sources[@]}"; do
      shasum -a 256 "$source"
    done
    shasum -a 256 "$objects_rsp"
    hash_object_response_file_inputs
    stat -f '%m %z %N' src/common/libpgcommon_srv.a
    stat -f '%m %z %N' src/port/libpgport_srv.a
  } | shasum -a 256 | awk '{print $1}'
}

snowball_runtime_ready() {
  local module="$install_dir/lib/postgresql/dict_snowball.dylib"
  local sql="$install_dir/share/postgresql/snowball_create.sql"
  [ -s "$module" ] && [ ! -L "$module" ] || return 1
  [ -s "$sql" ] && [ ! -L "$sql" ] || return 1

  local stopword
  for stopword in \
    danish.stop \
    dutch.stop \
    english.stop \
    finnish.stop \
    french.stop \
    german.stop \
    hungarian.stop \
    italian.stop \
    nepali.stop \
    norwegian.stop \
    portuguese.stop \
    russian.stop \
    spanish.stop \
    swedish.stop \
    turkish.stop
  do
    local file="$install_dir/share/postgresql/tsearch_data/$stopword"
    [ -s "$file" ] && [ ! -L "$file" ] || return 1
  done
}

liboliphaunt_artifacts_current() {
  [ -d "$build_dir" ] || return 1
  [ -f "$build_stamp" ] || return 1
  [ "$(cat "$build_stamp")" = "$desired_build_hash" ] || return 1
  oliphaunt_icu_artifacts_ready "$icu_prefix" || return 1
  [ -f "$liboliphaunt_build_stamp" ] || return 1
  [ -x "$install_dir/bin/initdb" ] || return 1
  [ -x "$install_dir/bin/postgres" ] || return 1
  snowball_runtime_ready || return 1
  postgres_install_icu_ready || return 1
  [ -f "$objects_rsp" ] || return 1
  [ -f src/common/libpgcommon_srv.a ] || return 1
  [ -f src/port/libpgport_srv.a ] || return 1
  liboliphaunt_artifact_ready || return 1
  embedded_dict_snowball_module_ready || return 1
  embedded_plpgsql_module_ready || return 1

  local desired_liboliphaunt_hash
  if ! desired_liboliphaunt_hash="$(liboliphaunt_build_fingerprint)"; then
    return 1
  fi
  [ "$(cat "$liboliphaunt_build_stamp")" = "$desired_liboliphaunt_hash" ] || return 1
}

hash_extension_source_tree() {
  local source_dir="$1"
  [ -d "$source_dir" ] || return 0
  find "$source_dir" -type f \( \
    -name "CMakeLists.txt" -o \
    -name "*.cmake" -o \
    -name "configure" -o \
    -name "configure.ac" -o \
    -name "configure.in" -o \
    -name "*.am" -o \
    -name "*.m4" -o \
    -name "*.c" -o \
    -name "*.cc" -o \
    -name "*.cpp" -o \
    -name "*.h" -o \
    -name "*.hpp" -o \
    -name "*.sql" -o \
    -name "*.control" -o \
    -name "*.in" -o \
    -name "*.awk" -o \
    -name "*.l" -o \
    -name "*.pl" -o \
    -name "*.pm" -o \
    -name "*.py" -o \
    -name "*.sh" -o \
    -name "*.y" -o \
    -name "*.csv" -o \
    -name "*.dat" -o \
    -name "*.json" -o \
    -name "*.txt" -o \
    -name "*.xml" -o \
    -name "Makefile" -o \
    -name "*.mk" -o \
    -name "meson.build" -o \
    -name "meson_options.txt" \
  \) -print |
    LC_ALL=C sort |
    (
      set --
      while IFS= read -r file; do
        set -- "$@" "$file"
        if [ "$#" -ge 256 ]; then
          shasum -a 256 "$@"
          set --
        fi
      done
      [ "$#" -eq 0 ] || shasum -a 256 "$@"
    )
}

native_extension_component_field() {
  local extension="${1:?missing extension}"
  local field="${2:?missing native component field}"
  "$repo_root/tools/dev/bun.sh" \
    "$repo_root/src/extensions/tools/native-component-contract.mts" \
    field "$extension" native native-dynamic macos-arm64 "$field"
}

native_extension_component_sources() {
  native_extension_component_field "$1" sources
}

native_postgis_dependency_fingerprint() {
  {
    printf 'schema=oliphaunt-macos-postgis-dependencies-v1\n'
    printf 'arch=%s\n' "$(uname -m)"
    printf 'deployment_target=%s\n' "$macos_deployment_target"
    printf 'native_cflags=%s\n' "$native_cflags"
    printf 'apple_toolchain=%s\n' "$apple_toolchain_hash"
    native_command_identity postgis_cc "$postgis_cc"
    native_command_identity postgis_cxx "$native_cxx"
    native_command_identity cmake cmake
    native_command_identity make make
    native_command_identity ar ar
    native_command_identity ranlib ranlib
    native_command_identity sqlite3 sqlite3
    shasum -a 256 "$script_path"
    shasum -a 256 "$script_dir/postgis-dependency-cache.sh"
    shasum -a 256 "$source_manifest"
    shasum -a 256 "$repo_root/src/extensions/catalog/native-components.toml"

    local dependency source_dir
    while IFS= read -r dependency; do
      [ -n "$dependency" ] || continue
      source_dir="$repo_root/target/oliphaunt-sources/checkouts/$dependency"
      exact_checkout_identity "postgis_dependency.$dependency" "$source_dir" || return 1
      hash_extension_source_tree "$source_dir"
    done < <(native_extension_component_sources postgis)
  } | shasum -a 256 | awk '{print $1}'
}

extension_build_fingerprint() {
  local postgis_dependency_hash=""
  if native_extensions_include_postgis; then
    postgis_dependency_hash="$(native_postgis_dependency_fingerprint)" || return 1
  fi

  {
    printf 'schema=oliphaunt-macos-native-extensions-v2\n'
    printf 'pg_version=%s\n' "$pg_version"
    printf 'cc=%s\n' "$CC"
    printf 'postgis_cc=%s\n' "$postgis_cc"
    printf 'postgis_use_pinned_deps=%s\n' "${OLIPHAUNT_POSTGIS_USE_PINNED_DEPS:-0}"
    printf 'native_extension_sql_names=%s\n' "${OLIPHAUNT_NATIVE_EXTENSION_SQL_NAMES:-${OLIPHAUNT_EXTENSION_SQL_NAMES:-}}"
    printf 'build_hash=%s\n' "$desired_build_hash"
    printf 'normal_be_dllibs=%s\n' "$normal_module_be_dllibs"
    printf 'embedded_be_dllibs=%s\n' "$embedded_module_be_dllibs"
    stat -f '%m %z %N' "$install_dir/bin/postgres"
    shasum -a 256 "$repo_root/src/native/runtime/include/oliphaunt.h"
    shasum -a 256 "$repo_root/src/native/runtime/src/liboliphaunt_internal.h"
    local source
    for source in "${liboliphaunt_sources[@]}"; do
      shasum -a 256 "$source"
    done
    printf 'contrib_extensions=%s\n' "${contrib_extensions[*]}"
    printf 'external_extensions=%s\n' "${external_extensions[*]}"
    shasum -a 256 "$repo_root/src/extensions/generated/contrib-build.tsv"
    shasum -a 256 "$repo_root/src/extensions/generated/pgxs-build.tsv"
    native_command_identity extension_make make
    native_command_identity extension_ar ar
    native_command_identity extension_ranlib ranlib
    native_command_identity extension_perl perl
    native_command_identity extension_autoconf autoconf
    native_command_identity extension_automake automake
    if native_contrib_extensions_include pgcrypto; then
      openssl_dependency_identity || return 1
    fi

    local extension source_rel extension_checkout
    for extension in "${contrib_extensions[@]}"; do
      printf 'contrib:%s\n' "$extension"
      hash_extension_source_tree "$build_dir/contrib/$extension"
    done
    for extension in "${external_extensions[@]}"; do
      printf 'external:%s\n' "$extension"
      source_rel="$(oliphaunt_native_external_extension_source_rel "$repo_root" "$extension" || true)"
      [ -n "$source_rel" ] || {
        echo "unknown external extension source mapping: $extension" >&2
        return 1
      }
      extension_checkout="$repo_root/$source_rel"
      exact_checkout_identity "extension.$extension" "$extension_checkout" || return 1
      hash_extension_source_tree "$extension_checkout"
    done
    if native_extensions_include_postgis; then
      local dependency
      local postgis_time_helper="$repo_root/src/extensions/external/postgis/tools/reproducible-time.sh"
      printf 'postgis-dependency-fingerprint=%s\n' "$postgis_dependency_hash"
      # shellcheck source=/dev/null
      . "$postgis_time_helper"
      printf 'postgis_source_date_epoch=%s\n' "$(oliphaunt_postgis_source_date_epoch "$repo_root")"
      shasum -a 256 \
        "$postgis_time_helper" \
        "$repo_root/src/extensions/external/postgis/tools/reproducible-bin/date"
      while IFS= read -r dependency; do
        [ -n "$dependency" ] || continue
        if [ -d "$repo_root/target/oliphaunt-sources/checkouts/$dependency" ]; then
          printf 'postgis-dependency:%s\n' "$dependency"
          local dependency_checkout="$repo_root/target/oliphaunt-sources/checkouts/$dependency"
          exact_checkout_identity "postgis_dependency.$dependency" "$dependency_checkout" || return 1
          hash_extension_source_tree "$dependency_checkout"
        fi
      done < <(native_extension_component_sources postgis)
      postgis_host_dependency_identity || return 1
    fi
    hash_extension_source_tree "$repo_root/src/extensions/contrib/portable-uuid"
  } | shasum -a 256 | awk '{print $1}'
}

packaged_extension_modules_avoid_provider_collisions() {
  local engine_symbols
  local module
  local module_path
  engine_symbols="$(mktemp "${TMPDIR:-/tmp}/oliphaunt-engine-symbols.XXXXXX")"
  if ! nm -gU "$lib_out" > "$engine_symbols"; then
    rm -f "$engine_symbols"
    return 1
  fi
  for module in "${required_extension_modules[@]}"; do
    module_path="$install_dir/lib/postgresql/$module.dylib"
    [ -f "$module_path" ] || continue
    if ! nm -m "$module_path" 2>/dev/null |
      awk -v require_namespaced_dynahash=1 \
        -f "$macos_provider_collision_audit" "$engine_symbols" -; then
      echo "packaged extension module binds liboliphaunt engine symbols to another Mach-O provider: $module_path" >&2
      rm -f "$engine_symbols"
      return 1
    fi
  done
  rm -f "$engine_symbols"
}

embedded_extension_modules_avoid_provider_collisions() {
  local engine_symbols
  local module
  local module_path
  engine_symbols="$(mktemp "${TMPDIR:-/tmp}/oliphaunt-engine-symbols.XXXXXX")"
  if ! nm -gU "$lib_out" > "$engine_symbols"; then
    rm -f "$engine_symbols"
    return 1
  fi
  for module in "${required_extension_modules[@]}" dict_snowball plpgsql; do
    module_path="$embedded_modules_dir/$module.dylib"
    [ -f "$module_path" ] || continue
    if ! nm -m "$module_path" 2>/dev/null |
      awk -v allowed_engine_provider=liboliphaunt \
        -v require_namespaced_dynahash=1 \
        -f "$macos_provider_collision_audit" "$engine_symbols" -; then
      echo "embedded extension module has an invalid liboliphaunt symbol provider: $module_path" >&2
      rm -f "$engine_symbols"
      return 1
    fi
  done
  rm -f "$engine_symbols"
}

embedded_core_module_avoids_provider_collisions() {
  local module="$1"
  local engine_symbols
  local module_path="$embedded_modules_dir/$module.dylib"
  [ -f "$module_path" ] || return 1
  engine_symbols="$(mktemp "${TMPDIR:-/tmp}/oliphaunt-engine-symbols.XXXXXX")"
  if ! nm -gU "$lib_out" > "$engine_symbols"; then
    rm -f "$engine_symbols"
    return 1
  fi
  if ! nm -m "$module_path" 2>/dev/null |
    awk -v allowed_engine_provider=liboliphaunt \
      -v require_namespaced_dynahash=1 \
      -f "$macos_provider_collision_audit" "$engine_symbols" -; then
    rm -f "$engine_symbols"
    return 1
  fi
  rm -f "$engine_symbols"
}

embedded_dict_snowball_avoids_provider_collisions() {
  embedded_core_module_avoids_provider_collisions dict_snowball
}

embedded_plpgsql_avoids_provider_collisions() {
  embedded_core_module_avoids_provider_collisions plpgsql
}

native_extension_artifacts_ready() {
  local extension
  for extension in "${required_extension_controls[@]}"; do
    if [ ! -f "$install_dir/share/postgresql/extension/$extension.control" ]; then
      return 1
    fi
    if ! compgen -G "$install_dir/share/postgresql/extension/$extension--*.sql" >/dev/null; then
      return 1
    fi
  done

  local module
  for module in "${required_extension_modules[@]}"; do
    if [ ! -f "$install_dir/lib/postgresql/$module.dylib" ]; then
      return 1
    fi
    if module_depends_on_liboliphaunt "$install_dir/lib/postgresql/$module.dylib"; then
      return 1
    fi
    if ! module_avoids_main_executable_bindings "$install_dir/lib/postgresql/$module.dylib"; then
      return 1
    fi
    if [ ! -f "$embedded_modules_dir/$module.dylib" ]; then
      return 1
    fi
  done
  embedded_dict_snowball_module_ready || return 1
  embedded_plpgsql_module_ready || return 1
  if native_extensions_include_postgis; then
    [ -f "$install_dir/share/postgresql/proj/proj.db" ] || return 1
  fi
  packaged_extension_modules_avoid_provider_collisions || return 1
  embedded_extension_modules_avoid_provider_collisions || return 1
}

base_runtime_optional_extensions_absent() {
  local extension
  for extension in "${required_extension_controls[@]}"; do
    if [ -f "$install_dir/share/postgresql/extension/$extension.control" ]; then
      return 1
    fi
  done

  local module
  for module in "${required_extension_modules[@]}"; do
    if [ -f "$install_dir/lib/postgresql/$module.dylib" ]; then
      return 1
    fi
  done

  [ ! -d "$install_dir/share/postgresql/contrib" ] || return 1
  [ ! -d "$install_dir/share/postgresql/proj" ] || return 1
}

prune_base_runtime_optional_extensions() {
  if [ "${OLIPHAUNT_BUILD_EXTENSIONS:-0}" != "0" ]; then
    return 0
  fi

  local extension_dir="$install_dir/share/postgresql/extension"
  local module_dir="$install_dir/lib/postgresql"
  local extension
  if [ -d "$extension_dir" ]; then
    for extension in "${required_extension_controls[@]}"; do
      rm -f "$extension_dir/$extension.control"
      rm -f "$extension_dir/$extension--"*.sql
    done
    rm -f "$extension_dir/postgis"*.sql "$extension_dir/rtpostgis"*.sql
    rm -f "$extension_dir/uninstall_postgis.sql" "$extension_dir/uninstall_legacy.sql"
    rm -f "$extension_dir/pgtap-"*.sql "$extension_dir/uninstall_pgtap.sql"
  fi

  local module
  if [ -d "$module_dir" ]; then
    for module in "${required_extension_modules[@]}"; do
      rm -f "$module_dir/$module.dylib"
    done
  fi

  if [ -L "$embedded_modules_dir" ] || { [ -e "$embedded_modules_dir" ] && [ ! -d "$embedded_modules_dir" ]; }; then
    rm -rf "$embedded_modules_dir"
  fi
  mkdir -p "$embedded_modules_dir"
  local core_module
  for core_module in dict_snowball.dylib plpgsql.dylib; do
    if [ -L "$embedded_modules_dir/$core_module" ] ||
      { [ -e "$embedded_modules_dir/$core_module" ] && [ ! -f "$embedded_modules_dir/$core_module" ]; }; then
      rm -rf "$embedded_modules_dir/$core_module"
    fi
  done
  find "$embedded_modules_dir" -mindepth 1 -maxdepth 1 ! -name dict_snowball.dylib ! -name plpgsql.dylib -exec rm -rf {} +

  rm -rf "$install_dir/share/postgresql/contrib" "$install_dir/share/postgresql/proj"
}

base_embedded_module_closure_ready() {
  [ -d "$embedded_modules_dir" ] || return 1
  [ ! -L "$embedded_modules_dir" ] || return 1
  local core_module
  for core_module in dict_snowball.dylib plpgsql.dylib; do
    [ -f "$embedded_modules_dir/$core_module" ] || return 1
    [ ! -L "$embedded_modules_dir/$core_module" ] || return 1
  done

  local entry
  while IFS= read -r -d '' entry; do
    case "$(basename "$entry")" in
      dict_snowball.dylib|plpgsql.dylib) ;;
      *) return 1 ;;
    esac
  done < <(find "$embedded_modules_dir" -mindepth 1 -maxdepth 1 -print0)
}

native_extension_artifacts_current() {
  [ -d "$build_dir" ] || return 1
  [ -f "$build_stamp" ] || return 1
  [ "$(cat "$build_stamp")" = "$desired_build_hash" ] || return 1
  [ -x "$install_dir/bin/postgres" ] || return 1
  [ -f "$lib_out" ] || return 1
  [ -d "$build_dir/contrib" ] || return 1
  [ -f "$extension_build_stamp" ] || return 1

  local desired_extension_hash
  if ! desired_extension_hash="$(extension_build_fingerprint)"; then
    return 1
  fi
  [ "$(cat "$extension_build_stamp")" = "$desired_extension_hash" ] || return 1
  native_extension_artifacts_ready || return 1
}

if [ "$(uname -s)" != "Darwin" ]; then
  echo "native PostgreSQL 18 liboliphaunt build currently targets macOS only" >&2
  exit 2
fi

if ! verify_source_manifest; then
  echo "native liboliphaunt source manifest does not match build constants: $source_manifest" >&2
  exit 1
fi
oliphaunt_icu_require_source "$icu_source_dir"

native_cc="${OLIPHAUNT_CC:-cc}"
native_cxx="${OLIPHAUNT_CXX:-c++}"
cc=("$native_cc")
cxx=("$native_cxx")
ccache_mode="${OLIPHAUNT_CCACHE:-auto}"
ccache_bin=""
if [ "$ccache_mode" != "0" ] && [ "$ccache_mode" != "off" ]; then
  if [ "$ccache_mode" != "auto" ]; then
    ccache_bin="$ccache_mode"
  else
    ccache_bin="$(command -v ccache || true)"
  fi
  if [ -n "$ccache_bin" ]; then
    cc=("$ccache_bin" "${cc[@]}")
    cxx=("$ccache_bin" "${cxx[@]}")
  fi
fi
export CC="${cc[*]}"
export CXX="${cxx[*]}"

native_cflags="$(oliphaunt_native_release_cflags -fPIC "-mmacosx-version-min=$macos_deployment_target" -DOLIPHAUNT_EMBEDDED)"
apple_toolchain_hash="$(apple_toolchain_identity | shasum -a 256 | awk '{print $1}')"
desired_patch_hash="$(patch_series_hash)"
desired_build_hash="$(
  {
    printf 'generation_schema=2\n'
    printf 'pg_version=%s\n' "$pg_version"
    printf 'pg_sha256=%s\n' "$pg_sha256"
    printf 'patches=%s\n' "$desired_patch_hash"
    printf 'cc=%s\n' "$CC"
    printf 'cxx=%s\n' "$CXX"
    printf 'macos_deployment_target=%s\n' "$macos_deployment_target"
    printf 'native_cflags=%s\n' "$native_cflags"
    printf 'apple_toolchain=%s\n' "$apple_toolchain_hash"
    printf 'icu_source=%s\n' "$(oliphaunt_icu_source_commit "$icu_source_dir")"
    printf 'icu_script=%s\n' "$(oliphaunt_icu_script_sha256)"
    printf 'postgres_configure=with-icu\n'
    printf 'build_script=%s\n' "$(shasum -a 256 "$script_path" | awk '{print $1}')"
    printf 'backend_objects_makefile=%s\n' "$(shasum -a 256 "$script_dir/postgres-backend-objects.mk" | awk '{print $1}')"
    shasum -a 256 "$repo_root/tools/packaging/apple/archives.sh"
    printf 'common_script=%s\n' "$(shasum -a 256 "$script_dir/common.sh" | awk '{print $1}')"
    printf 'fetch_script=%s\n' "$(shasum -a 256 "$repo_root/src/third-party/postgres/fetch-source.sh" | awk '{print $1}')"
    printf 'source_manifest=%s\n' "$(shasum -a 256 "$source_manifest" | awk '{print $1}')"
    printf 'module_audit=%s\n' "$(shasum -a 256 "$macos_module_nm_audit" | awk '{print $1}')"
    printf 'provider_audit=%s\n' "$(shasum -a 256 "$macos_provider_collision_audit" | awk '{print $1}')"
  } | shasum -a 256 | awk '{print $1}'
)"
current_generation_hash=""
if [ -L "$generation_stamp" ] ||
  { [ -e "$generation_stamp" ] && [ ! -f "$generation_stamp" ]; }; then
  echo "discarding malformed macOS native generation stamp: $generation_stamp" >&2
  rm -rf "$generation_stamp"
fi
if [ -f "$generation_stamp" ]; then
  current_generation_hash="$(cat "$generation_stamp")"
fi

# Exact extension carriers are shared by standalone-server and embedded
# profiles. Darwin's -bundle_loader records PostgreSQL imports against the
# main-executable ordinal, which makes an embedded host search node/bun/deno
# instead of the process-global liboliphaunt image. Flat dynamic lookup works
# in both profiles and is backed by the runtime's RTLD_GLOBAL contract.
normal_module_be_dllibs="-undefined dynamic_lookup"
embedded_module_be_dllibs="-L$out_dir -loliphaunt -Wl,-rpath,$out_dir"
postgis_cc="${OLIPHAUNT_POSTGIS_CC:-$native_cc}"
# Preserve the compiler identity and explicit override separately from its launcher.
postgis_cc_string="${OLIPHAUNT_POSTGIS_CC:-$CC}"
portable_uuid_dir="$repo_root/src/extensions/contrib/portable-uuid"
native_uuid_dependency_dir="$work_root/portable-uuid-native"
native_uuid_archive="$native_uuid_dependency_dir/lib/libuuid.a"

if [ "$script_mode" = "--check-oliphaunt-current" ]; then
  if [ -d "$build_dir" ] && (cd "$build_dir" && liboliphaunt_artifacts_current); then
    echo "native liboliphaunt dylib is current"
    exit 0
  fi
  echo "native liboliphaunt dylib is missing or stale" >&2
  exit 1
fi

if [ "$script_mode" = "--check-extension-artifacts-current" ]; then
  if native_extension_artifacts_current; then
    echo "native extension artifacts are current"
    exit 0
  fi
  echo "native extension artifacts are missing or stale" >&2
  exit 1
fi

if [ "$script_mode" != "build" ] && [ "$script_mode" != "--runtime-only" ]; then
  cat >&2 <<'MSG'
usage: src/native/runtime/bin/build-postgres18-macos.sh [--runtime-only|--print-required-extension-artifacts|--check-oliphaunt-current|--check-extension-artifacts-current]
MSG
  exit 2
fi

runtime_installed() {
  [ -x "$install_dir/bin/initdb" ] &&
    [ -x "$install_dir/bin/postgres" ] &&
    [ -f "$install_dir/share/postgresql/postgresql.conf.sample" ] &&
    snowball_runtime_ready &&
    oliphaunt_icu_files_data_ready "$icu_data_dir" &&
    [ -f "$postgres_runtime_stamp" ] &&
    [ "$(cat "$postgres_runtime_stamp")" = "$desired_build_hash" ] &&
    postgres_install_icu_ready &&
    normal_runtime_avoids_embedded_signal_providers &&
    { [ "${OLIPHAUNT_BUILD_EXTENSIONS:-0}" != "0" ] || base_runtime_optional_extensions_absent; }
}

normal_runtime_avoids_embedded_signal_providers() {
  [ -x "$install_dir/bin/postgres" ] || return 1
  local symbols
  if ! symbols="$(nm -gU "$install_dir/bin/postgres" 2>/dev/null)"; then
    return 1
  fi
  local symbol
  for symbol in _oliphaunt_embedded_kill _oliphaunt_embedded_raise; do
    if grep -Eq "[[:space:]]${symbol}$" <<< "$symbols"; then
      return 1
    fi
  done
}

install_normal_plpgsql_module() {
  make -C src/pl/plpgsql/src clean
  make -C src/pl/plpgsql/src \
    CC="$CC" \
    BE_DLLLIBS="$normal_module_be_dllibs" \
    install
}

copy_embedded_modules_from_dir() {
  local source_dir="$1"
  mkdir -p "$embedded_modules_dir"
  while IFS= read -r module; do
    cp -p "$module" "$embedded_modules_dir/$(basename "$module")"
  done < <(find "$source_dir" -maxdepth 1 -type f -name "*.dylib" -print)
}

macos_embedded_module_link_args() {
  local pg_ldflags="$1"
  local be_dllibs="$2"
  [ -z "$pg_ldflags" ] || printf '%s\n' "PG_LDFLAGS=$pg_ldflags"
  [ -z "$be_dllibs" ] || printf '%s\n' "BE_DLLLIBS=$be_dllibs"
}

compile_liboliphaunt_objects() {
  local index
  for index in "${!liboliphaunt_sources[@]}"; do
    $CC $(oliphaunt_native_release_cflags -fPIC) \
      -I"$repo_root/src/native/runtime/include" \
      -I"$repo_root/src/native/runtime/src" \
      -c "${liboliphaunt_sources[$index]}" \
      -o "${liboliphaunt_objects[$index]}"
  done
}

link_liboliphaunt_dylib() {
  $CC -dynamiclib -undefined dynamic_lookup \
    -Wl,-install_name,@rpath/liboliphaunt.dylib \
    -o "$lib_out" \
    "${liboliphaunt_objects[@]}" \
    @"$objects_rsp" \
    src/common/libpgcommon_srv.a \
    src/port/libpgport_srv.a \
    $icu_libs \
    -lpthread
}

build_liboliphaunt_dylib() {
  local desired_liboliphaunt_hash
  desired_liboliphaunt_hash="$(liboliphaunt_build_fingerprint)"

  if [ "${OLIPHAUNT_FORCE_RELINK:-0}" != "1" ] &&
    [ -f "$liboliphaunt_build_stamp" ] &&
    [ "$(cat "$liboliphaunt_build_stamp")" = "$desired_liboliphaunt_hash" ] &&
    liboliphaunt_artifact_ready; then
    echo "reusing native liboliphaunt dylib"
    return
  fi

  rm -f "$liboliphaunt_build_stamp"
  compile_liboliphaunt_objects
  link_liboliphaunt_dylib
  if ! liboliphaunt_artifact_ready; then
    echo "native liboliphaunt dylib did not export the required C ABI symbols" >&2
    exit 1
  fi
  printf '%s\n' "$desired_liboliphaunt_hash" > "$liboliphaunt_build_stamp"
}

audit_embedded_extension_modules() {
  if ! embedded_extension_modules_avoid_provider_collisions; then
    exit 1
  fi
}

audit_packaged_extension_modules() {
  local module
  local module_path
  for module in "${required_extension_modules[@]}"; do
    module_path="$install_dir/lib/postgresql/$module.dylib"
    [ -f "$module_path" ] || continue
    if module_depends_on_liboliphaunt "$module_path"; then
      echo "packaged extension module unexpectedly links directly against liboliphaunt: $module_path" >&2
      exit 1
    fi
    if ! module_avoids_main_executable_bindings "$module_path"; then
      echo "packaged extension module binds unresolved symbols to the host main executable: $module_path" >&2
      echo "Darwin extension carriers must leave those imports dynamically resolvable by a standalone or embedded host" >&2
      exit 1
    fi
  done
  if ! packaged_extension_modules_avoid_provider_collisions; then
    exit 1
  fi
}

native_postgis_dependency_root="${OLIPHAUNT_NATIVE_POSTGIS_DEPENDENCY_ROOT:-$work_root/postgis-native-dependencies}"
native_postgis_dependency_build_roots=(
  "$work_root/gdal-native-build"
  "$work_root/json-c-native-build"
  "$work_root/sqlite-native-build"
  "$work_root/geos-native-build"
  "$work_root/libxml2-native-build"
  "$work_root/proj-native-build"
)
native_postgis_dependency_required_outputs=(
  "$native_postgis_dependency_root/gdal/bin/gdal-config"
  "$native_postgis_dependency_root/gdal/include/gdal.h"
  "$native_postgis_dependency_root/gdal/lib/libgdal.a"
  "$native_postgis_dependency_root/gdal/share/gdal/gdalvrt.xsd"
  "$native_postgis_dependency_root/json-c/lib/libjson-c.a"
  "$native_postgis_dependency_root/sqlite/lib/libsqlite3.a"
  "$native_postgis_dependency_root/geos/lib/libgeos_c.a"
  "$native_postgis_dependency_root/geos/lib/libgeos.a"
  "$native_postgis_dependency_root/libxml2/lib/libxml2.a"
  "$native_postgis_dependency_root/libxml2/bin/xml2-config"
  "$native_postgis_dependency_root/proj/lib/libproj.a"
  "$native_postgis_dependency_root/proj/share/proj/proj.db"
)
postgis_configure_env=()
postgis_make_args=()
postgis_bison_tool=""

invalidate_native_extension_dependency_cache() {
  rm -rf "$native_uuid_dependency_dir" "$work_root/postgis-native-dependency-scripts"
}

native_postgis_fail() {
  echo "PostGIS native dependency build: $*" >&2
  exit 1
}

native_postgis_require_tools() {
  local cmd
  for cmd in cmake rsync sqlite3; do
    command -v "$cmd" >/dev/null 2>&1 || native_postgis_fail "missing required command: $cmd"
  done
}

configure_postgis_parser_tools() {
  postgis_bison_tool="$(native_postgis_find_modern_bison || true)"
  if [ -z "$postgis_bison_tool" ]; then
    native_postgis_fail "PostGIS requires GNU bison 3 or newer; install Homebrew bison or set OLIPHAUNT_BISON"
  fi
  postgis_configure_env+=(
    "BISON=$postgis_bison_tool"
    "YACC=$postgis_bison_tool -y"
  )
  postgis_make_args+=(
    "BISON=$postgis_bison_tool"
    "YACC=$postgis_bison_tool -y"
  )
}

native_postgis_dependency_archive() {
  local name="$1"
  local archive="$2"
  [ -s "$archive" ] && [ ! -L "$archive" ] ||
    native_postgis_fail "missing, empty, or linked dependency archive for $name: $archive"
}

native_postgis_cmake_install() {
  local source_dir="$1"
  local build_root="$2"
  local dependency_dir="$3"
  shift 3
  CMAKE_C_COMPILER_LAUNCHER="${ccache_bin:-}" \
    CMAKE_CXX_COMPILER_LAUNCHER="${ccache_bin:-}" \
    cmake -S "$source_dir" -B "$build_root" \
    -DCMAKE_INSTALL_PREFIX="$dependency_dir" \
    -DCMAKE_POSITION_INDEPENDENT_CODE=ON \
    -DCMAKE_C_COMPILER="$native_cc" \
    -DCMAKE_CXX_COMPILER="$native_cxx" \
    "-DCMAKE_C_COMPILER_LAUNCHER=${ccache_bin:-}" \
    "-DCMAKE_CXX_COMPILER_LAUNCHER=${ccache_bin:-}" \
    "$@" >> "$postgis_dependency_log" 2>&1
  CMAKE_C_COMPILER_LAUNCHER="${ccache_bin:-}" \
    CMAKE_CXX_COMPILER_LAUNCHER="${ccache_bin:-}" \
    cmake --build "$build_root" --target install -- -j"$jobs" >> "$postgis_dependency_log" 2>&1
}

build_native_postgis_jsonc_dependency() {
  local source_dir="$repo_root/target/oliphaunt-sources/checkouts/json-c"
  local dependency_dir="$native_postgis_dependency_root/json-c"
  local build_root="$work_root/json-c-native-build"
  local archive="$dependency_dir/lib/libjson-c.a"
  if [ -f "$archive" ] && [ -d "$dependency_dir/include/json-c" ]; then
    native_postgis_dependency_archive json-c "$archive"
    return 0
  fi
  [ -f "$source_dir/CMakeLists.txt" ] || native_postgis_fail "missing JSON-C checkout: $source_dir"
  rm -rf "$build_root" "$dependency_dir"
  native_postgis_cmake_install "$source_dir" "$build_root" "$dependency_dir" \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DBUILD_SHARED_LIBS=OFF \
    -DBUILD_STATIC_LIBS=ON \
    -DBUILD_APPS=OFF \
    -DBUILD_TESTING=OFF \
    -DDISABLE_WERROR=ON
  [ -f "$archive" ] || native_postgis_fail "JSON-C build did not produce $archive"
  native_postgis_dependency_archive json-c "$archive"
}

build_native_postgis_sqlite_dependency() {
  local source_dir="$repo_root/target/oliphaunt-sources/checkouts/sqlite"
  local dependency_dir="$native_postgis_dependency_root/sqlite"
  local build_root="$work_root/sqlite-native-build"
  local archive="$dependency_dir/lib/libsqlite3.a"
  if [ -f "$archive" ] && [ -f "$dependency_dir/include/sqlite3.h" ]; then
    native_postgis_dependency_archive sqlite "$archive"
    return 0
  fi
  [ -x "$source_dir/configure" ] || native_postgis_fail "missing SQLite checkout: $source_dir"
  rm -rf "$build_root" "$dependency_dir"
  mkdir -p "$build_root" "$dependency_dir/include" "$dependency_dir/lib"
  rsync -a --delete --exclude .git "$source_dir/" "$build_root/"
  (
    cd "$build_root"
    CC="$CC" CFLAGS="$(oliphaunt_native_release_cflags -fPIC)" ./configure \
      --disable-shared \
      --enable-static \
      --prefix="$dependency_dir" >> "$postgis_dependency_log" 2>&1
    make -j"$jobs" sqlite3.c >> "$postgis_dependency_log" 2>&1
    "${cc[@]}" $(oliphaunt_native_release_cflags -fPIC) \
      -DSQLITE_THREADSAFE=0 \
      -DSQLITE_OMIT_LOAD_EXTENSION \
      -c sqlite3.c \
      -o sqlite3.o >> "$postgis_dependency_log" 2>&1
    ar crs "$archive" sqlite3.o >> "$postgis_dependency_log" 2>&1
    ranlib "$archive" >> "$postgis_dependency_log" 2>&1
    cp -p sqlite3.h sqlite3ext.h "$dependency_dir/include/"
  )
  [ -f "$archive" ] || native_postgis_fail "SQLite build did not produce $archive"
  native_postgis_dependency_archive sqlite "$archive"
}

build_native_postgis_geos_dependency() {
  local source_dir="$repo_root/target/oliphaunt-sources/checkouts/geos"
  local dependency_dir="$native_postgis_dependency_root/geos"
  local build_root="$work_root/geos-native-build"
  local geos_c_archive="$dependency_dir/lib/libgeos_c.a"
  local geos_archive="$dependency_dir/lib/libgeos.a"
  if [ -f "$geos_c_archive" ] && [ -f "$geos_archive" ] && [ -f "$dependency_dir/include/geos_c.h" ]; then
    native_postgis_dependency_archive geos-c "$geos_c_archive"
    native_postgis_dependency_archive geos "$geos_archive"
    return 0
  fi
  [ -f "$source_dir/CMakeLists.txt" ] || native_postgis_fail "missing GEOS checkout: $source_dir"
  rm -rf "$build_root" "$dependency_dir"
  native_postgis_cmake_install "$source_dir" "$build_root" "$dependency_dir" \
    -DBUILD_SHARED_LIBS=OFF \
    -DBUILD_TESTING=OFF \
    -DBUILD_BENCHMARKS=OFF \
    -DBUILD_GEOSOP=OFF \
    -DGEOS_BUILD_DEVELOPER=OFF
  [ -f "$geos_c_archive" ] || native_postgis_fail "GEOS build did not produce $geos_c_archive"
  [ -f "$geos_archive" ] || native_postgis_fail "GEOS build did not produce $geos_archive"
  native_postgis_dependency_archive geos-c "$geos_c_archive"
  native_postgis_dependency_archive geos "$geos_archive"
}

build_native_postgis_libxml2_dependency() {
  local source_dir="$repo_root/target/oliphaunt-sources/checkouts/libxml2"
  local dependency_dir="$native_postgis_dependency_root/libxml2"
  local build_root="$work_root/libxml2-native-build"
  local archive="$dependency_dir/lib/libxml2.a"
  if [ -f "$archive" ] && [ -x "$dependency_dir/bin/xml2-config" ]; then
    native_postgis_dependency_archive libxml2 "$archive"
    return 0
  fi
  [ -f "$source_dir/CMakeLists.txt" ] || native_postgis_fail "missing libxml2 checkout: $source_dir"
  rm -rf "$build_root" "$dependency_dir"
  native_postgis_cmake_install "$source_dir" "$build_root" "$dependency_dir" \
    -DBUILD_SHARED_LIBS=OFF \
    -DLIBXML2_WITH_PROGRAMS=OFF \
    -DLIBXML2_WITH_TESTS=OFF \
    -DLIBXML2_WITH_PYTHON=OFF \
    -DLIBXML2_WITH_THREADS=OFF \
    -DLIBXML2_WITH_MODULES=OFF \
    -DLIBXML2_WITH_ICONV=OFF \
    -DLIBXML2_WITH_ZLIB=OFF \
    -DLIBXML2_WITH_LZMA=OFF \
    -DLIBXML2_WITH_HTTP=OFF
  [ -f "$archive" ] || native_postgis_fail "libxml2 build did not produce $archive"
  native_postgis_dependency_archive libxml2 "$archive"
}

build_native_postgis_proj_dependency() {
  local source_dir="$repo_root/target/oliphaunt-sources/checkouts/proj"
  local dependency_dir="$native_postgis_dependency_root/proj"
  local sqlite_dir="$native_postgis_dependency_root/sqlite"
  local build_root="$work_root/proj-native-build"
  local archive="$dependency_dir/lib/libproj.a"
  if [ -f "$archive" ] && [ -f "$dependency_dir/share/proj/proj.db" ]; then
    native_postgis_dependency_archive proj "$archive"
    return 0
  fi
  [ -f "$source_dir/CMakeLists.txt" ] || native_postgis_fail "missing PROJ checkout: $source_dir"
  [ -f "$sqlite_dir/lib/libsqlite3.a" ] || native_postgis_fail "PROJ dependency requires SQLite archive first"
  rm -rf "$build_root" "$dependency_dir"
  native_postgis_cmake_install "$source_dir" "$build_root" "$dependency_dir" \
    -DBUILD_SHARED_LIBS=OFF \
    "-DSQLite3_INCLUDE_DIR=$sqlite_dir/include" \
    "-DSQLite3_LIBRARY=$sqlite_dir/lib/libsqlite3.a" \
    "-DEXE_SQLITE3=$(command -v sqlite3)" \
    -DENABLE_TIFF=OFF \
    -DENABLE_CURL=OFF \
    -DENABLE_EMSCRIPTEN_FETCH=OFF \
    -DHAVE_LIBDL=OFF \
    -DBUILD_APPS=OFF \
    -DBUILD_TESTING=OFF \
    -DBUILD_EXAMPLES=OFF \
    -DEMBED_RESOURCE_FILES=ON \
    -DUSE_ONLY_EMBEDDED_RESOURCE_FILES=ON
  mkdir -p "$dependency_dir/share/proj"
  if [ -f "$build_root/data/proj.db" ]; then
    cp -p "$build_root/data/proj.db" "$dependency_dir/share/proj/proj.db"
  fi
  [ -f "$archive" ] || native_postgis_fail "PROJ build did not produce $archive"
  [ -f "$dependency_dir/share/proj/proj.db" ] || native_postgis_fail "PROJ build did not produce proj.db"
  native_postgis_dependency_archive proj "$archive"
}

build_native_postgis_gdal_dependency() {
  local source_dir="$repo_root/target/oliphaunt-sources/checkouts/gdal"
  local dependency_dir="$native_postgis_dependency_root/gdal"
  local geos_dir="$native_postgis_dependency_root/geos"
  local jsonc_dir="$native_postgis_dependency_root/json-c"
  local libxml2_dir="$native_postgis_dependency_root/libxml2"
  local proj_dir="$native_postgis_dependency_root/proj"
  local sqlite_dir="$native_postgis_dependency_root/sqlite"
  local build_root="$work_root/gdal-native-build"
  local archive="$dependency_dir/lib/libgdal.a"
  if [ -f "$archive" ] && [ -f "$dependency_dir/include/gdal.h" ] && [ -x "$dependency_dir/bin/gdal-config" ]; then
    native_postgis_dependency_archive gdal "$archive"
    return 0
  fi
  [ -f "$source_dir/CMakeLists.txt" ] || native_postgis_fail "missing GDAL checkout: $source_dir"
  [ -f "$proj_dir/lib/libproj.a" ] || native_postgis_fail "GDAL dependency requires PROJ first"
  rm -rf "$build_root" "$dependency_dir"
  # Preserve the release date in the pinned header instead of probing the enclosing checkout.
  local gdal_source_commit
  gdal_source_commit="$(git -C "$source_dir" rev-parse HEAD)"
  GDAL_SHA1SUM="$gdal_source_commit" \
  native_postgis_cmake_install "$source_dir" "$build_root" "$dependency_dir" \
    -DCMAKE_BUILD_TYPE=Release \
    -DBASH_COMPLETIONS_DIR= \
    -DBUILD_SHARED_LIBS=OFF \
    -DBUILD_APPS=OFF \
    -DBUILD_CSHARP_BINDINGS=OFF \
    -DBUILD_JAVA_BINDINGS=OFF \
    -DBUILD_PYTHON_BINDINGS=OFF \
    -DBUILD_TESTING=OFF \
    -DGDAL_BUILD_OPTIONAL_DRIVERS=OFF \
    -DGDAL_OBJECT_LIBRARIES_POSITION_INDEPENDENT_CODE=ON \
    -DOGR_BUILD_OPTIONAL_DRIVERS=OFF \
    -DGDAL_ENABLE_DRIVER_GTIFF=ON \
    -DGDAL_ENABLE_DRIVER_VRT=ON \
    -DOGR_ENABLE_DRIVER_GEOJSON=ON \
    -DOGR_ENABLE_DRIVER_SHAPE=ON \
    -DGDAL_USE_EXTERNAL_LIBS=OFF \
    -DGDAL_USE_INTERNAL_LIBS=ON \
    -DGDAL_USE_OPENMP=OFF \
    -DGDAL_USE_CURL=OFF \
    -DGDAL_USE_OPENSSL=OFF \
    -DGDAL_USE_GEOS=ON \
    "-DGEOS_INCLUDE_DIR=$geos_dir/include" \
    "-DGEOS_LIBRARY=$geos_dir/lib/libgeos_c.a" \
    -DGDAL_USE_JSONC=ON \
    -DGDAL_USE_JSONC_INTERNAL=OFF \
    "-DJSONC_INCLUDE_DIR=$jsonc_dir/include/json-c" \
    "-DJSONC_LIBRARY=$jsonc_dir/lib/libjson-c.a" \
    -DGDAL_USE_LIBXML2=ON \
    "-DLIBXML2_INCLUDE_DIR=$libxml2_dir/include/libxml2" \
    "-DLIBXML2_LIBRARY=$libxml2_dir/lib/libxml2.a" \
    -DGDAL_USE_PROJ=ON \
    "-DPROJ_INCLUDE_DIR=$proj_dir/include" \
    "-DPROJ_LIBRARY=$proj_dir/lib/libproj.a" \
    -DGDAL_USE_SQLITE3=ON \
    "-DSQLite3_INCLUDE_DIR=$sqlite_dir/include" \
    "-DSQLite3_LIBRARY=$sqlite_dir/lib/libsqlite3.a" \
    -DACCEPT_MISSING_SQLITE3_MUTEX_ALLOC=ON
  [ -f "$archive" ] || native_postgis_fail "GDAL build did not produce $archive"
  [ -x "$dependency_dir/bin/gdal-config" ] || native_postgis_fail "GDAL build did not produce gdal-config"
  native_postgis_dependency_archive gdal "$archive"
}

build_native_postgis_dependencies() {
  native_postgis_require_tools
  local wanted
  wanted="$(native_postgis_dependency_fingerprint)"
  oliphaunt_postgis_dependency_cache_prepare \
    "$native_postgis_dependency_root" \
    "$wanted" \
    "${native_postgis_dependency_build_roots[@]}"
  mkdir -p "$(dirname "$postgis_dependency_log")"
  : > "$postgis_dependency_log"
  local component
  while IFS= read -r component; do
    case "$component" in
      geos) build_native_postgis_geos_dependency ;;
      sqlite) build_native_postgis_sqlite_dependency ;;
      proj) build_native_postgis_proj_dependency ;;
      libxml2) build_native_postgis_libxml2_dependency ;;
      json-c) build_native_postgis_jsonc_dependency ;;
      gdal) build_native_postgis_gdal_dependency ;;
      "") ;;
      *) native_postgis_fail "unsupported native PostGIS component for macos-arm64: $component" ;;
    esac
  done < <(native_extension_components postgis)
  oliphaunt_postgis_dependency_cache_commit \
    "$native_postgis_dependency_root" \
    "$wanted" \
    "${native_postgis_dependency_required_outputs[@]}"
}

native_postgis_geos_config_script() {
  local path="$1"
  cat > "$path" <<EOF
#!/bin/sh
set -eu
case "\${1:-}" in
  --clibs|--libs)
    echo "-L$native_postgis_dependency_root/geos/lib -lgeos_c -lgeos -lc++"
    ;;
  --cflags)
    echo "-I$native_postgis_dependency_root/geos/include"
    ;;
  --version)
    echo "3.15.0"
    ;;
  *)
    exec "$native_postgis_dependency_root/geos/bin/geos-config" "\$@"
    ;;
esac
EOF
  chmod +x "$path"
}

native_postgis_gdal_config_script() {
  local path="$1"
  local real_config="$native_postgis_dependency_root/gdal/bin/gdal-config"
  local real_libs
  real_libs="$("$real_config" --libs)"
  cat > "$path" <<EOF
#!/bin/sh
set -eu
case "\${1:-}" in
  --libs|--dep-libs)
    echo "$real_libs -L$native_postgis_dependency_root/geos/lib -lgeos -L$native_postgis_dependency_root/sqlite/lib -lsqlite3"
    ;;
  *) exec "$real_config" "\$@" ;;
esac
EOF
  chmod +x "$path"
}

native_postgis_pkg_config_script() {
  local path="$1"
  cat > "$path" <<EOF
#!/bin/sh
set -eu
case "\${1:-}" in
  --atleast-pkgconfig-version) exit 0 ;;
esac
pkg=""
for arg in "\$@"; do
  case "\$arg" in
    proj*) pkg="proj"; break ;;
    json-c*) pkg="json-c"; break ;;
  esac
done
case "\$pkg" in
  proj)
    case " \$* " in
      *" --exists "*) exit 0 ;;
      *" --modversion "*) echo "9.9.0"; exit 0 ;;
      *" --cflags "*) echo "-I$native_postgis_dependency_root/proj/include"; exit 0 ;;
      *" --libs "*) echo "-L$native_postgis_dependency_root/proj/lib -lproj -L$native_postgis_dependency_root/sqlite/lib -lsqlite3 -lc++"; exit 0 ;;
    esac
    ;;
  json-c)
    case " \$* " in
      *" --exists "*) exit 0 ;;
      *" --modversion "*) echo "0.19"; exit 0 ;;
      *" --cflags "*) echo "-I$native_postgis_dependency_root/json-c/include -I$native_postgis_dependency_root/json-c/include/json-c"; exit 0 ;;
      *" --libs "*) echo "-L$native_postgis_dependency_root/json-c/lib -ljson-c"; exit 0 ;;
    esac
    ;;
esac
exit 1
EOF
  chmod +x "$path"
}

use_native_postgis_dependency_bundle() {
  build_native_postgis_dependencies
  local scripts_dir="$work_root/postgis-native-dependency-scripts"
  rm -rf "$scripts_dir"
  mkdir -p "$scripts_dir"
  native_postgis_geos_config_script "$scripts_dir/geos-config"
  native_postgis_gdal_config_script "$scripts_dir/gdal-config"
  native_postgis_pkg_config_script "$scripts_dir/pkg-config"

  postgis_proj_prefix="$native_postgis_dependency_root/proj"
  postgis_configure_args=(
    "--with-gdalconfig=$scripts_dir/gdal-config"
    "--with-geosconfig=$scripts_dir/geos-config"
    "--with-jsondir=$native_postgis_dependency_root/json-c"
    "--with-xml2config=$native_postgis_dependency_root/libxml2/bin/xml2-config"
  )
  postgis_configure_env=(
    "PATH=$scripts_dir:$PATH"
    "PKG_CONFIG=$scripts_dir/pkg-config"
    "PKG_CONFIG_ALLOW_SYSTEM_CFLAGS=1"
    "PKG_CONFIG_ALLOW_SYSTEM_LIBS=1"
    "PKG_CONFIG_LIBDIR=$native_postgis_dependency_root/json-c/lib/pkgconfig:$native_postgis_dependency_root/proj/lib/pkgconfig:$native_postgis_dependency_root/sqlite/lib/pkgconfig"
    "PKG_CONFIG_PATH=$native_postgis_dependency_root/json-c/lib/pkgconfig:$native_postgis_dependency_root/proj/lib/pkgconfig:$native_postgis_dependency_root/sqlite/lib/pkgconfig"
    "CPPFLAGS=-I$native_postgis_dependency_root/gdal/include -I$native_postgis_dependency_root/libxml2/include/libxml2 -I$native_postgis_dependency_root/proj/include -I$native_postgis_dependency_root/json-c/include -I$native_postgis_dependency_root/json-c/include/json-c -I$native_postgis_dependency_root/geos/include"
    "LDFLAGS=-L$native_postgis_dependency_root/gdal/lib -L$native_postgis_dependency_root/geos/lib -L$native_postgis_dependency_root/proj/lib -L$native_postgis_dependency_root/sqlite/lib -L$native_postgis_dependency_root/json-c/lib -L$native_postgis_dependency_root/libxml2/lib"
    "LIBS=-lsqlite3 -lc++"
    "JSONC_CFLAGS=-I$native_postgis_dependency_root/json-c/include -I$native_postgis_dependency_root/json-c/include/json-c"
    "JSONC_LIBS=-L$native_postgis_dependency_root/json-c/lib -ljson-c"
    "CXX=${OLIPHAUNT_CXX:-c++}"
  )
  postgis_make_args=(
    "LDFLAGS=-L$native_postgis_dependency_root/gdal/lib -L$native_postgis_dependency_root/geos/lib -L$native_postgis_dependency_root/proj/lib -L$native_postgis_dependency_root/sqlite/lib -L$native_postgis_dependency_root/json-c/lib -L$native_postgis_dependency_root/libxml2/lib"
    "LIBS=-lgdal -lgeos_c -lgeos -lproj -lsqlite3 -ljson-c -lxml2 -lc++"
  )
}

pgcrypto_make_args=()
configure_pgcrypto_make_args() {
  local openssl_prefix
  openssl_prefix="$(native_openssl_prefix)"
  pgcrypto_make_args=("PG_CPPFLAGS=-I$openssl_prefix/include")
  if [ -f "$openssl_prefix/lib/libcrypto.a" ]; then
    pgcrypto_make_args+=("PG_LDFLAGS=$openssl_prefix/lib/libcrypto.a")
  else
    pgcrypto_make_args+=("PG_LDFLAGS=-L$openssl_prefix/lib" "LIBS=-lcrypto")
  fi
}

postgis_configure_args=()
postgis_proj_prefix=""
configure_postgis_configure_args() {
  postgis_configure_env=()
  postgis_make_args=()
  if [ "${OLIPHAUNT_POSTGIS_USE_PINNED_DEPS:-0}" = "1" ]; then
    use_native_postgis_dependency_bundle
    configure_postgis_parser_tools
    return
  fi

  local geos_config
  geos_config="$(native_dependency_tool \
    OLIPHAUNT_GEOS_CONFIG \
    geos-config \
    geos \
    /opt/homebrew/opt/geos/bin/geos-config \
    /usr/local/opt/geos/bin/geos-config || true)"
  local proj_prefix
  proj_prefix="$(native_dependency_prefix \
    OLIPHAUNT_PROJ_PREFIX \
    proj \
    /opt/homebrew/opt/proj \
    /usr/local/opt/proj || true)"
  local json_prefix
  json_prefix="$(native_dependency_prefix \
    OLIPHAUNT_JSONC_PREFIX \
    json-c \
    /opt/homebrew/opt/json-c \
    /usr/local/opt/json-c || true)"
  if [ -z "$geos_config" ] || [ -z "$proj_prefix" ] || [ -z "$json_prefix" ]; then
    echo "PostGIS native dependencies were not all available from the host; building pinned dependencies from target/oliphaunt-sources/checkouts" >&2
    use_native_postgis_dependency_bundle
    configure_postgis_parser_tools
    return
  fi

  postgis_proj_prefix="$proj_prefix"
  postgis_configure_args=(
    "--with-geosconfig=$geos_config"
    "--with-projdir=$proj_prefix"
    "--with-jsondir=$json_prefix"
  )
  configure_postgis_parser_tools
}

build_native_uuid_dependency() {
  local object="$native_uuid_dependency_dir/portable_uuid.o"

  if [ -f "$native_uuid_archive" ] && [ -d "$native_uuid_dependency_dir/include/uuid" ]; then
    return 0
  fi
  [ -f "$portable_uuid_dir/portable_uuid.c" ] || {
    echo "portable UUID source is missing: $portable_uuid_dir" >&2
    exit 1
  }

  rm -rf "$native_uuid_dependency_dir"
  mkdir -p "$native_uuid_dependency_dir/include" "$native_uuid_dependency_dir/lib"
  cp -R "$portable_uuid_dir/include/uuid" "$native_uuid_dependency_dir/include/"
  $CC $native_cflags \
    -I"$portable_uuid_dir/include" \
    -I"$build_dir/src/include" \
    -I"$build_dir/src/include/port" \
    -c "$portable_uuid_dir/portable_uuid.c" \
    -o "$object"
  ar crs "$native_uuid_archive" "$object"
  ranlib "$native_uuid_archive"
  [ -s "$native_uuid_archive" ] || {
    echo "portable UUID native build did not produce $native_uuid_archive" >&2
    exit 1
  }
}

native_extension_components() {
  native_extension_component_field "$1" components
}

build_contrib_extension() {
  local extension="$1"
  local -a extra_make_args
  local -a embedded_extra_make_args
  local extra_make_args_count=0
  local embedded_extra_make_args_count=0
  local embedded_pg_ldflags="$embedded_module_be_dllibs"
  local arg component component_arg
  while IFS= read -r component; do
    case "$component" in
      openssl)
        configure_pgcrypto_make_args
        for component_arg in "${pgcrypto_make_args[@]}"; do
          extra_make_args+=("$component_arg")
          extra_make_args_count=$((extra_make_args_count + 1))
        done
        ;;
      portable-uuid)
        build_native_uuid_dependency
        extra_make_args+=(
          "PG_CPPFLAGS=-I$portable_uuid_dir/include -DHAVE_UUID_E2FS=1 -DHAVE_UUID_UUID_H=1"
          "UUID_LIBS=$native_uuid_archive"
        )
        extra_make_args_count=$((extra_make_args_count + 2))
        ;;
      "") ;;
      *) native_postgis_fail "unsupported native contrib component for $extension/macos-arm64: $component" ;;
    esac
  done < <(native_extension_components "$extension")
  if [ "$extra_make_args_count" -gt 0 ]; then
    for arg in "${extra_make_args[@]}"; do
      case "$arg" in
        PG_LDFLAGS=*)
          embedded_pg_ldflags="${arg#PG_LDFLAGS=} $embedded_pg_ldflags"
          ;;
        *)
          embedded_extra_make_args+=("$arg")
          embedded_extra_make_args_count=$((embedded_extra_make_args_count + 1))
          ;;
      esac
    done
  fi
  while IFS= read -r arg; do
    [ -n "$arg" ] || continue
    embedded_extra_make_args+=("$arg")
    embedded_extra_make_args_count=$((embedded_extra_make_args_count + 1))
  done < <(macos_embedded_module_link_args "$embedded_pg_ldflags" "$embedded_module_be_dllibs")

  make -C "contrib/$extension" clean
  if [ "$extra_make_args_count" -gt 0 ]; then
    make -C "contrib/$extension" \
      CC="$CC" \
      BE_DLLLIBS="$normal_module_be_dllibs" \
      "${extra_make_args[@]}" \
      install
  else
    make -C "contrib/$extension" \
      CC="$CC" \
      BE_DLLLIBS="$normal_module_be_dllibs" \
      install
  fi
  make -C "contrib/$extension" clean
  if [ "$embedded_extra_make_args_count" -gt 0 ]; then
    make -C "contrib/$extension" \
      CC="$CC" \
      CFLAGS="$native_cflags" \
      "${embedded_extra_make_args[@]}" \
      all
  else
    make -C "contrib/$extension" \
      CC="$CC" \
      CFLAGS="$native_cflags" \
      all
  fi
  copy_embedded_modules_from_dir "contrib/$extension"
}

pgxs_extension_link_args() {
  local extension="$1"
  local link_kind="$2"
  local link_flags="$3"
  local be_dllibs="$link_flags"
  case "$extension" in
    pg_textsearch|pgvector|vector)
      if [ -n "$be_dllibs" ]; then
        be_dllibs="$be_dllibs -lm"
      else
        printf '%s\n' "SHLIB_LINK=-lm"
      fi
      ;;
    *)
      ;;
  esac
  if [ -n "$link_flags" ]; then
    case "$link_kind" in
      normal)
        printf '%s\n' "BE_DLLLIBS=$be_dllibs"
        ;;
      embedded)
        macos_embedded_module_link_args "$link_flags" "$be_dllibs"
        ;;
      *)
        echo "unknown PGXS extension link kind: $link_kind" >&2
        exit 1
        ;;
    esac
  fi
}

pgxs_extension_source_rel() {
  local extension="$1"
  [ "$extension" != postgis ] || return 1
  oliphaunt_native_external_extension_source_rel "$repo_root" "$extension"
}

build_pgxs_extension() {
  local extension="$1"
  local source_rel
  source_rel="$(pgxs_extension_source_rel "$extension" || true)"
  [ -n "$source_rel" ] || native_extension_filter_fail "unknown PGXS extension source mapping: $extension"
  local checkout="$repo_root/$source_rel"
  local build_checkout="$work_root/external-$extension"
  local -a normal_link_args=()
  local -a embedded_link_args=()
  while IFS= read -r arg; do
    [ -n "$arg" ] || continue
    normal_link_args+=("$arg")
  done < <(pgxs_extension_link_args "$extension" "normal" "$normal_module_be_dllibs")
  while IFS= read -r arg; do
    [ -n "$arg" ] || continue
    embedded_link_args+=("$arg")
  done < <(pgxs_extension_link_args "$extension" "embedded" "$embedded_module_be_dllibs")
  if [ ! -d "$checkout" ]; then
    echo "native extension checkout is missing: $checkout" >&2
    exit 1
  fi
  rm -rf "$build_checkout"
  mkdir -p "$(dirname "$build_checkout")"
  cp -a "$checkout/." "$build_checkout/"
  rm -rf "$build_checkout/.git"
  make -C "$build_checkout" \
    PG_CONFIG="$install_dir/bin/pg_config" \
    clean
  make -C "$build_checkout" \
    PG_CONFIG="$install_dir/bin/pg_config" \
    CC="$CC" \
    OPTFLAGS="" \
    "${normal_link_args[@]}" \
    install
  make -C "$build_checkout" \
    PG_CONFIG="$install_dir/bin/pg_config" \
    clean
  make -C "$build_checkout" \
    PG_CONFIG="$install_dir/bin/pg_config" \
    CC="$CC" \
    CFLAGS="$native_cflags" \
    OPTFLAGS="" \
    "${embedded_link_args[@]}" \
    all
  copy_embedded_modules_from_dir "$build_checkout"
}

normalize_installed_module_suffix() {
  local stem="$1"
  local module_dir="$install_dir/lib/postgresql"
  if [ ! -f "$module_dir/$stem.dylib" ] && [ -f "$module_dir/$stem.so" ]; then
    cp -p "$module_dir/$stem.so" "$module_dir/$stem.dylib"
  fi
}

copy_embedded_postgis_module() {
  local source_dir="$1"
  local stem="$2"
  local candidate
  mkdir -p "$embedded_modules_dir"
  for candidate in "$source_dir/$stem.dylib" "$source_dir/$stem.so"; do
    if [ -f "$candidate" ]; then
      cp -p "$candidate" "$embedded_modules_dir/$stem.dylib"
      if ! module_depends_on_liboliphaunt "$embedded_modules_dir/$stem.dylib"; then
        echo "embedded PostGIS is not linked against liboliphaunt: $embedded_modules_dir/$stem.dylib" >&2
        exit 1
      fi
      return
    fi
  done
  echo "PostGIS embedded module was not produced under $source_dir" >&2
  exit 1
}

stage_postgis_data_files() {
  local postgis_build_dir="$1"
  local proj_db=""
  local candidate
  for candidate in \
    "$postgis_build_dir/share/proj/proj.db" \
    "${postgis_proj_prefix:-}/share/proj/proj.db" \
    "${OLIPHAUNT_PROJ_PREFIX:-}/share/proj/proj.db" \
    "${OLIPHAUNT_PROJ_DATADIR:-}/proj.db" \
    /opt/homebrew/opt/proj/share/proj/proj.db \
    /usr/local/opt/proj/share/proj/proj.db \
    /opt/homebrew/share/proj/proj.db \
    /usr/local/share/proj/proj.db
  do
    [ -n "$candidate" ] || continue
    if [ -f "$candidate" ]; then
      proj_db="$candidate"
      break
    fi
  done
  if [ -z "$proj_db" ]; then
    echo "PostGIS requires proj/proj.db; set OLIPHAUNT_PROJ_DATADIR or install PROJ data files" >&2
    exit 1
  fi
  mkdir -p "$install_dir/share/postgresql/proj"
  cp -p "$proj_db" "$install_dir/share/postgresql/proj/proj.db"
  local gdal_data="$native_postgis_dependency_root/gdal/share/gdal"
  [ -f "$gdal_data/gdalvrt.xsd" ] || native_postgis_fail "PostGIS requires the pinned GDAL runtime data"
  rm -rf "$install_dir/share/postgresql/gdal"
  mkdir -p "$install_dir/share/postgresql/gdal"
  cp -a "$gdal_data/." "$install_dir/share/postgresql/gdal/"
}

patch_postgis_generated_makefiles() {
  local postgis_build_dir="$1"
  local makefile
  while IFS= read -r makefile; do
    perl -0pi -e 's/\$\(LIBTOOL\) --mode=compile \$\(CC\)/\$(LIBTOOL) --tag=CC --mode=compile \$(CC)/g' "$makefile"
  done < <(find "$postgis_build_dir" -name Makefile -type f -print)
}

build_postgis_extension() {
  local checkout="$repo_root/target/oliphaunt-sources/checkouts/postgis"
  local postgis_build_dir="$work_root/postgis-native"
  if [ ! -f "$checkout/configure.ac" ]; then
    echo "native PostGIS checkout is missing or incomplete: $checkout" >&2
    echo "run the source-spine fetch before building native PostGIS artifacts" >&2
    exit 1
  fi
  configure_postgis_configure_args

  rm -rf "$postgis_build_dir"
  mkdir -p "$(dirname "$postgis_build_dir")"
  cp -a "$checkout/." "$postgis_build_dir/"
  rm -rf "$postgis_build_dir/.git"

  (
    cd "$postgis_build_dir"
    local postgis_time_helper="$repo_root/src/extensions/external/postgis/tools/reproducible-time.sh"
    # shellcheck source=/dev/null
    . "$postgis_time_helper"
    oliphaunt_postgis_enable_reproducible_time "$repo_root"
    # Upstream revision generation must identify PostGIS, not the enclosing repository.
    export GIT_DIR="$checkout/.git"
    local -a embedded_postgis_make_args=()
    local embedded_postgis_has_ldflags=0
    local embedded_postgis_ldflags="$embedded_module_be_dllibs"
    local arg
    for arg in "${postgis_make_args[@]}"; do
      case "$arg" in
        LDFLAGS=*)
          embedded_postgis_make_args+=("LDFLAGS=$embedded_postgis_ldflags ${arg#LDFLAGS=}")
          embedded_postgis_has_ldflags=1
          ;;
        *)
          embedded_postgis_make_args+=("$arg")
          ;;
      esac
    done
    if [ "$embedded_postgis_has_ldflags" -eq 0 ]; then
      embedded_postgis_make_args+=("LDFLAGS=$embedded_postgis_ldflags")
    fi

    export CC="$postgis_cc_string"
    if [ ! -f configure ]; then
      ./autogen.sh
    fi
    if [ "${#postgis_configure_env[@]}" -gt 0 ]; then
      export "${postgis_configure_env[@]}"
    fi
    ./configure \
      --prefix="$install_dir" \
      --with-pgconfig="$install_dir/bin/pg_config" \
      "${postgis_configure_args[@]}" \
      --without-protobuf \
      --without-sfcgal \
      --without-address-standardizer \
      --disable-nls

    patch_postgis_generated_makefiles "$postgis_build_dir"
    # PostGIS' generated revision header is referenced through postgis_config.h.
    # Build it before parallel sub-makes so compiler jobs cannot race the
    # top-level header generation target.
    make postgis_revision.h
    make clean || true
    make postgis_revision.h
    make -C doc CC="$postgis_cc_string" "${postgis_make_args[@]}" comments-install
    make -j"$jobs" -C postgis CC="$postgis_cc_string" BE_DLLLIBS="$normal_module_be_dllibs" "${postgis_make_args[@]}" install
    make -j"$jobs" -C raster/rt_core CC="$postgis_cc_string" "${postgis_make_args[@]}" all
    make -j"$jobs" -C raster/rt_pg CC="$postgis_cc_string" BE_DLLLIBS="$normal_module_be_dllibs" "${postgis_make_args[@]}" install
    make -j"$jobs" -C topology CC="$postgis_cc_string" BE_DLLLIBS="$normal_module_be_dllibs" "${postgis_make_args[@]}" install
    # PostGIS extension SQL generation shares raster helper outputs, so keep
    # this packaging phase serial.
    make -j1 -C extensions CC="$postgis_cc_string" "${postgis_make_args[@]}" all
    make -j1 -C extensions CC="$postgis_cc_string" "${postgis_make_args[@]}" install
    make -C postgis clean || true
    make postgis_revision.h
    make -j"$jobs" -C postgis CC="$postgis_cc_string" CFLAGS="$native_cflags" BE_DLLLIBS="$embedded_module_be_dllibs" "${embedded_postgis_make_args[@]}" all
    make -C raster/rt_pg clean || true
    make -C topology clean || true
    make -j"$jobs" -C raster/rt_pg CC="$postgis_cc_string" CFLAGS="$native_cflags" BE_DLLLIBS="$embedded_module_be_dllibs" "${embedded_postgis_make_args[@]}" all
    make -j"$jobs" -C topology CC="$postgis_cc_string" CFLAGS="$native_cflags" BE_DLLLIBS="$embedded_module_be_dllibs" "${embedded_postgis_make_args[@]}" all
  )

  normalize_installed_module_suffix postgis-3
  normalize_installed_module_suffix postgis_raster-3
  normalize_installed_module_suffix postgis_topology-3
  copy_embedded_postgis_module "$postgis_build_dir/postgis" postgis-3
  copy_embedded_postgis_module "$postgis_build_dir/raster/rt_pg" postgis_raster-3
  copy_embedded_postgis_module "$postgis_build_dir/topology" postgis_topology-3
  stage_postgis_data_files "$postgis_build_dir"
}

embedded_core_module_ready() {
  local stem="$1"
  local module="$embedded_modules_dir/$stem.dylib"
  module_depends_on_liboliphaunt "$module" &&
    module_has_postgres_symbols_bound_to_liboliphaunt "$module" &&
    embedded_core_module_avoids_provider_collisions "$stem"
}

embedded_dict_snowball_module_ready() {
  embedded_core_module_ready dict_snowball
}

embedded_plpgsql_module_ready() {
  embedded_core_module_ready plpgsql
}

build_embedded_dict_snowball_module() {
  local module="$embedded_modules_dir/dict_snowball.dylib"
  local desired_module_hash
  local stamp_stage
  desired_module_hash="$(
    {
      printf 'pg_version=%s\n' "$pg_version"
      printf 'build_hash=%s\n' "$desired_build_hash"
      printf 'cc=%s\n' "$CC"
      printf 'embedded_be_dllibs=%s\n' "$embedded_module_be_dllibs"
      shasum -a 256 "$script_path" | awk '{print "script=" $1}'
    } | shasum -a 256 | awk '{print $1}'
  )"
  if [ -f "$embedded_dict_snowball_build_stamp" ] &&
    [ "$(cat "$embedded_dict_snowball_build_stamp")" = "$desired_module_hash" ] &&
    embedded_dict_snowball_module_ready; then
    return
  fi
  rm -f "$module" "$embedded_dict_snowball_build_stamp"
  make -C src/backend/snowball clean
  make -C src/backend/snowball \
    CC="$CC" \
    CFLAGS="$native_cflags" \
    BE_DLLLIBS="$embedded_module_be_dllibs" \
    all
  mkdir -p "$embedded_modules_dir"
  cp -p src/backend/snowball/dict_snowball.dylib "$module"
  if ! embedded_dict_snowball_module_ready; then
    echo "embedded dict_snowball does not bind PostgreSQL symbols to liboliphaunt without provider collisions: $module" >&2
    exit 1
  fi
  stamp_stage="$embedded_dict_snowball_build_stamp.tmp.$$"
  printf '%s\n' "$desired_module_hash" > "$stamp_stage"
  mv -f "$stamp_stage" "$embedded_dict_snowball_build_stamp"
}

build_embedded_plpgsql_module() {
  local module="$embedded_modules_dir/plpgsql.dylib"
  local desired_module_hash
  local stamp_stage
  desired_module_hash="$(
    {
      printf 'pg_version=%s\n' "$pg_version"
      printf 'build_hash=%s\n' "$desired_build_hash"
      printf 'cc=%s\n' "$CC"
      printf 'embedded_be_dllibs=%s\n' "$embedded_module_be_dllibs"
      shasum -a 256 "$script_path" | awk '{print "script=" $1}'
    } | shasum -a 256 | awk '{print $1}'
  )"
  if [ -f "$embedded_plpgsql_build_stamp" ] &&
    [ "$(cat "$embedded_plpgsql_build_stamp")" = "$desired_module_hash" ] &&
    module_depends_on_liboliphaunt "$module" &&
    module_has_postgres_symbols_bound_to_liboliphaunt "$module" &&
    embedded_plpgsql_avoids_provider_collisions; then
    return
  fi
  rm -f "$module" "$embedded_plpgsql_build_stamp"
  make -C src/pl/plpgsql/src clean
  make -C src/pl/plpgsql/src \
    CC="$CC" \
    CFLAGS="$native_cflags" \
    BE_DLLLIBS="$embedded_module_be_dllibs" \
    all
  mkdir -p "$embedded_modules_dir"
  cp -p src/pl/plpgsql/src/plpgsql.dylib "$module"
  if ! module_depends_on_liboliphaunt "$module"; then
    echo "embedded plpgsql is not linked against liboliphaunt: $module" >&2
    exit 1
  fi
  if ! module_has_postgres_symbols_bound_to_liboliphaunt "$module"; then
    echo "embedded plpgsql does not bind PostgreSQL symbols to liboliphaunt: $module" >&2
    exit 1
  fi
  if ! embedded_plpgsql_avoids_provider_collisions; then
    echo "embedded plpgsql has an invalid liboliphaunt symbol provider: $module" >&2
    exit 1
  fi
  stamp_stage="$embedded_plpgsql_build_stamp.tmp.$$"
  printf '%s\n' "$desired_module_hash" > "$stamp_stage"
  mv -f "$stamp_stage" "$embedded_plpgsql_build_stamp"
}

build_native_extension_artifacts() {
  if [ "${OLIPHAUNT_BUILD_EXTENSIONS:-0}" = "0" ]; then
    return
  fi

  local desired_extension_hash
  desired_extension_hash="$(extension_build_fingerprint)"

  if [ "${OLIPHAUNT_FORCE_EXTENSION_REBUILD:-0}" != "1" ] &&
    [ -f "$extension_build_stamp" ] &&
    [ "$(cat "$extension_build_stamp")" = "$desired_extension_hash" ] &&
    native_extension_artifacts_ready; then
    audit_embedded_extension_modules
    echo "reusing native extension artifacts"
    return
  fi

  rm -f "$extension_build_stamp"
  rm -f "$embedded_modules_dir/age.dylib" "$embedded_modules_dir/pg_hashids.dylib"
  invalidate_native_extension_dependency_cache

  local extension
  for extension in "${contrib_extensions[@]}"; do
    build_contrib_extension "$extension"
  done

  for extension in "${external_extensions[@]}"; do
    if [ "$extension" = "postgis" ]; then
      build_postgis_extension
    else
      build_pgxs_extension "$extension"
    fi
  done

  audit_packaged_extension_modules
  audit_embedded_extension_modules
  if ! native_extension_artifacts_ready; then
    echo "native extension build did not produce the required normal and embedded artifacts" >&2
    exit 1
  fi

  # Some extension builds generate source/header files inside their checkout or
  # contrib directory. Stamp the post-build fingerprint so --check-current
  # verifies the actual artifact-producing tree instead of the pre-build input
  # shape.
  desired_extension_hash="$(extension_build_fingerprint)"
  printf '%s\n' "$desired_extension_hash" > "$extension_build_stamp"
}

# A finished generation needs no configure, ICU make walk, or object rebuild.
if [ "$script_mode" = build ] &&
  [ "$current_generation_hash" = "$desired_build_hash" ] &&
  [ "${OLIPHAUNT_FORCE_RELINK:-0}" != 1 ] &&
  [ "${OLIPHAUNT_FORCE_EXTENSION_REBUILD:-0}" != 1 ] &&
  [ -d "$build_dir" ] && [ ! -L "$build_dir" ] &&
  [ -d "$install_dir" ] && [ ! -L "$install_dir" ] &&
  [ -d "$out_dir" ] && [ ! -L "$out_dir" ] &&
  (cd "$build_dir" && runtime_installed && liboliphaunt_artifacts_current) &&
  { if [ "${OLIPHAUNT_BUILD_EXTENSIONS:-0}" = 0 ]; then
      base_embedded_module_closure_ready
    else
      native_extension_artifacts_current
    fi; }; then
  embedded_dict_snowball_avoids_provider_collisions
  embedded_plpgsql_avoids_provider_collisions
  if [ "${OLIPHAUNT_BUILD_EXTENSIONS:-0}" != 0 ]; then
    audit_packaged_extension_modules
    audit_embedded_extension_modules
  fi
  echo "reusing finished macOS native build" >&2
  echo "$lib_out"
  exit 0
fi

jobs="${OLIPHAUNT_JOBS:-$(sysctl -n hw.ncpu 2>/dev/null || echo 4)}"
mkdir -p "$source_cache"

macos_generation_roots_coherent() {
  local root
  local present=0
  for root in "$build_dir" "$install_dir" "$out_dir"; do
    if [ -L "$root" ] || { [ -e "$root" ] && [ ! -d "$root" ]; }; then
      return 1
    fi
    if [ -d "$root" ]; then
      present=$((present + 1))
    fi
  done
  [ "$present" -eq 0 ] || [ "$present" -eq 3 ]
}

if [ "$current_generation_hash" != "$desired_build_hash" ] || ! macos_generation_roots_coherent; then
  echo "invalidating stale macOS native build generation"
  rm -rf \
    "$build_dir" \
    "$install_dir" \
    "$out_dir" \
    "$icu_native_build_dir" \
    "$icu_build_dir" \
    "$icu_prefix" \
    "$work_root/icu"
  generation_stamp_stage="$generation_stamp.tmp.$$"
  rm -rf "$generation_stamp_stage"
  printf '%s\n' "$desired_build_hash" > "$generation_stamp_stage"
  mv -f "$generation_stamp_stage" "$generation_stamp"
fi
mkdir -p "$out_dir"

icu_host="$(sh "$icu_source_dir/config.guess")"
oliphaunt_icu_build_target \
  "$icu_source_dir" \
  "$icu_native_build_dir" \
  "$icu_build_dir" \
  "$icu_prefix" \
  "$jobs" \
  "macos" \
  "$icu_host" \
  "$CC" \
  "$CXX" \
  "ar" \
  "ranlib" \
  "$native_cflags" \
  "$native_cflags -std=c++17" \
  ""

oliphaunt_fetch_postgresql_source_archive "$tarball" "$pg_version" "$pg_sha256" "$pg_url"

(
  cd "$source_cache"
  printf '%s  %s\n' "$pg_sha256" "postgresql-${pg_version}.tar.bz2" | shasum -a 256 -c -
)

postgres_source_configure_complete() {
  [ -f "$build_dir/config.status" ] &&
    [ -f "$build_dir/src/include/pg_config.h" ]
}

postgres_source_configure_reusable() {
  if postgres_source_configure_complete; then
    return 0
  fi
  [ ! -f "$build_dir/config.status" ] &&
    [ ! -f "$build_dir/config.log" ]
}

if [ -d "$build_dir" ] && ! postgres_source_configure_reusable; then
  echo "discarding incomplete PostgreSQL configure tree at $build_dir" >&2
  rm -rf "$build_dir"
fi

if [ ! -d "$build_dir" ]; then
  tar -xjf "$tarball" -C "$work_root"
fi

cd "$build_dir"

if [ ! -f "$build_stamp" ]; then
  git init -q
  bash "$repo_root/src/third-party/postgres/apply-series.sh" "$build_dir" "$patch_series_file"
  printf '%s\n' "$desired_build_hash" > "$build_stamp"
fi

if [ ! -f config.status ]; then
  echo "Using CC=$CC"
  CPPFLAGS="$icu_cflags" \
  LDFLAGS="-L$icu_prefix/lib" \
  ICU_CFLAGS="$icu_cflags" \
  ICU_LIBS="$icu_libs" \
    ./configure \
    --prefix="$install_dir" \
    --without-readline \
    --with-icu \
    --without-llvm \
    --without-pam \
    --with-openssl=no \
    --without-zlib \
    --disable-nls
fi

if ! postgres_source_configure_complete; then
  echo "PostgreSQL configure did not produce config.status and src/include/pg_config.h" >&2
  exit 1
fi

# Build and install a normal PostgreSQL tree first. initdb needs the matching
# sibling postgres binary and the installed share/lib tree needs core modules
# such as dict_snowball and plpgsql. Keep this separate from the embedded/PIC
# object pass so the runtime tools stay normal PostgreSQL while backend modules
# use embedded-friendly Darwin symbol lookup.
if ! runtime_installed; then
  rm -f "$postgres_runtime_stamp"
  # The embedded dylib pass intentionally rebuilds backend objects with
  # OLIPHAUNT_EMBEDDED. If the normal runtime install later becomes stale, do
  # not let make reuse those objects for the postgres/initdb toolchain.
  make clean CC="$CC"
  make -j"$jobs" CC="$CC"
  make install CC="$CC"
  if ! normal_runtime_avoids_embedded_signal_providers; then
    echo "normal PostgreSQL runtime unexpectedly exports the embedded signal boundary" >&2
    exit 1
  fi
fi

if module_depends_on_liboliphaunt "$install_dir/lib/postgresql/plpgsql.dylib"; then
  install_normal_plpgsql_module
fi
oliphaunt_icu_stage_data "$icu_prefix" "$icu_data_dir"
rm -rf "$install_dir/share/icu"
prune_base_runtime_optional_extensions
printf '%s\n' "$desired_build_hash" > "$postgres_runtime_stamp"

if [ "$script_mode" = "--runtime-only" ]; then
  echo "$install_dir"
  exit 0
fi

regenerate_backend_headers() {
  rm -f src/include/nodes/header-stamp src/include/utils/header-stamp
  make -C src/backend generated-headers CC="$CC"
}

native_backend_support_libraries_ready() {
  [ -f src/common/libpgcommon_srv.a ] || return 1
  [ -f src/port/libpgport_srv.a ] || return 1

  local symbols
  symbols="$(nm -gU src/port/libpgport_srv.a 2>/dev/null || true)"
  local symbol
  for symbol in _oliphaunt_embedded_kill _oliphaunt_embedded_raise; do
    grep -Eq "[[:space:]]${symbol}$" <<< "$symbols" || return 1
  done
}

build_native_backend_support_libraries() {
  # The normal runtime pass leaves non-embedded server archives in this build
  # tree. Rebuild both backend support archives before linking embedded backend
  # objects so port.h call sites and their pqsignal.c provider use one profile.
  make -C src/common clean
  make -C src/port clean
  make -C src/common \
    CC="$CC" \
    CFLAGS="$native_cflags" \
    libpgcommon_srv.a
  make -C src/port \
    CC="$CC" \
    CFLAGS="$native_cflags" \
    libpgport_srv.a

  if ! native_backend_support_libraries_ready; then
    echo "native backend support libraries do not provide the embedded signal boundary" >&2
    exit 1
  fi
}

native_backend_objects_ready() {
  for required in \
    src/backend/tcop/postgres.o \
    src/backend/libpq/be-secure.o \
    src/backend/libpq/pqcomm.o
  do
    if [ ! -f "$required" ]; then
      return 1
    fi
  done
  for objfile in src/backend/*/objfiles.txt; do
    if [ ! -s "$objfile" ]; then
      return 1
    fi
  done
  local symbols
  symbols="$(nm -g src/backend/tcop/postgres.o 2>/dev/null)" || return 1
  oliphaunt_text_has_nm_symbol "$symbols" "oliphaunt_embedded_main" || return 1
  native_backend_support_libraries_ready || return 1
}

validate_native_objects() {
  if ! native_backend_objects_ready; then
    echo "native backend object build did not produce the required embedded objects" >&2
    exit 1
  fi
}

liboliphaunt_objects=()
for source in "${liboliphaunt_sources[@]}"; do
  object="$out_dir/$(basename "${source%.c}").o"
  liboliphaunt_objects+=("$object")
done

# Rebuild backend objects for the dylib only when the patched backend object
# tree is missing. C ABI iteration should normally recompile and relink only the
# liboliphaunt translation units above.
if native_backend_objects_ready; then
  echo "reusing native PostgreSQL backend objects"
else
  make -C src/backend clean
  regenerate_backend_headers
  build_native_backend_support_libraries
  make -j"$jobs" -C src/backend \
    -f "$script_dir/postgres-backend-objects.mk" \
    CC="$CC" \
    CFLAGS="$native_cflags" \
    oliphaunt-backend-objects
  validate_native_objects
fi

make -C src/timezone CC="$CC" CFLAGS="$native_cflags" localtime.o pgtz.o strftime.o

{
  cat src/backend/*/objfiles.txt
  printf 'src/timezone/localtime.o src/timezone/pgtz.o src/timezone/strftime.o\n'
} | tr '[:space:]' '\n' | sed '/^$/d' > "$objects_rsp"

build_liboliphaunt_dylib
build_embedded_dict_snowball_module
build_embedded_plpgsql_module
if ! embedded_dict_snowball_avoids_provider_collisions; then
  echo "embedded dict_snowball has an invalid liboliphaunt symbol provider: $embedded_modules_dir/dict_snowball.dylib" >&2
  exit 1
fi
if ! embedded_plpgsql_avoids_provider_collisions; then
  echo "embedded plpgsql has an invalid liboliphaunt symbol provider: $embedded_modules_dir/plpgsql.dylib" >&2
  exit 1
fi
if [ "${OLIPHAUNT_BUILD_EXTENSIONS:-0}" = "0" ] && ! base_embedded_module_closure_ready; then
  echo "base macOS runtime must contain exactly regular embedded dict_snowball.dylib and plpgsql.dylib modules" >&2
  exit 1
fi
build_native_extension_artifacts

echo "$lib_out"
echo "Set LIBOLIPHAUNT_PATH=$lib_out"
echo "Set OLIPHAUNT_INITDB=$install_dir/bin/initdb"
echo "Set OLIPHAUNT_POSTGRES=$install_dir/bin/postgres"

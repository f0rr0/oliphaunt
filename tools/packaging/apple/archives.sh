#!/usr/bin/env bash
# Apple ar, ranlib, libtool and strip can each rewrite archive member dates.
# Set this in every process that creates or rewrites unsigned Apple archives.
export ZERO_AR_DATE=1

oliphaunt_order_xcframework_libraries() {
  local plist="$1/Info.plist" libraries
  # Xcode enumerates its completed slices in arbitrary order. Preserve all
  # slice metadata, including fields introduced by newer SDKs.
  libraries="$(plutil -extract AvailableLibraries json -o - "$plist" |
    jq -ceS '
      if type == "array" and length > 0 and
         all(.[]; .LibraryIdentifier | type == "string" and length > 0) and
         (unique_by(.LibraryIdentifier) | length) == length
      then sort_by(.LibraryIdentifier)
      else error("XCFramework requires unique, nonempty library identifiers")
      end
    ')" || return 1
  plutil -replace AvailableLibraries -json "$libraries" "$plist"
}

oliphaunt_create_xcframework() {
  local output="$1"
  shift
  xcodebuild -create-xcframework "$@" -output "$output" || return 1
  oliphaunt_order_xcframework_libraries "$output"
}

# Shared by device, simulator and desktop extension builds, including PostGIS.
archive_mobile_static_extension_objects() {
  local extension="$1" object_dir="$2" objects_file="$3" stem archive object
  local -a archive_objects=()
  stem="$(oliphaunt_mobile_static_extension_module_stem "$extension")" || return 1
  archive="$object_dir/liboliphaunt_extension_${stem:?}.a"
  while IFS= read -r object; do
    [ -n "$object" ] && archive_objects+=("$object")
  done < "$objects_file"
  if [ "${#archive_objects[@]}" -eq 0 ]; then
    echo "Apple static extension $extension has no object inputs" >&2
    return 1
  fi
  rm -f "$archive"
  "${libtool_path:?}" -static -o "$archive" "${archive_objects[@]}" || return 1
  [ -s "$archive" ] || { echo "empty Apple archive: $archive" >&2; return 1; }
}

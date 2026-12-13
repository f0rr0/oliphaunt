#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
. tools/packaging/apple/archives.sh
. src/native/runtime/bin/mobile-static-extensions.sh
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Control the input order even if Xcode happens to produce sorted records twice.
mkdir "$work/plist"
plist="$work/plist/Info.plist"
plutil -create xml1 "$plist"
plutil -insert AvailableLibraries -json '[{"LibraryIdentifier":"z","Other":[2,1]},{"LibraryIdentifier":"a"}]' "$plist"
oliphaunt_order_xcframework_libraries "$work/plist"
plutil -extract AvailableLibraries json -o - "$plist" |
  jq -e '. == [{"LibraryIdentifier":"a"},{"LibraryIdentifier":"z","Other":[2,1]}]' >/dev/null
for invalid in '[]' '[{}]' '[{"LibraryIdentifier":"a"},{"LibraryIdentifier":"a"}]'; do
  plutil -replace AvailableLibraries -json "$invalid" "$plist"
  if oliphaunt_order_xcframework_libraries "$work/plist" 2>/dev/null; then
    echo 'accepted ambiguous slice metadata' >&2
    exit 1
  fi
done

assemble() {
  OLIPHAUNT_MOBILE_STATIC_EXTENSIONS=vector \
    OLIPHAUNT_IOS_SIMULATOR_OUT="$root/iphonesimulator" OLIPHAUNT_IOS_DEVICE_OUT="$root/iphoneos" \
    OLIPHAUNT_MACOS_EXTENSION_OUT="$root/macosx" OLIPHAUNT_IOS_EXTENSION_XCFRAMEWORK_ROOT="$root/result" \
    bash src/native/runtime/bin/build-ios-extension-xcframeworks.sh "$@"
}

# Use the real archive, extension assembly, release stripping and SwiftPM ZIP path.
# Use small real native translation units. The carrier uses the vector layout
# only to exercise the shipping selector, without a PostgreSQL source checkout.
printf '#include <stdint.h>\nuint64_t oliphaunt_monotonic_ns(void);\n' > "$work/probe.h"
printf '#include "probe.h"\nint main(void) { return oliphaunt_monotonic_ns() == 0; }\n' > "$work/client.c"
for build in first second; do
  root="$work/$build"
  for sdk in iphoneos iphonesimulator macosx; do
    case "$sdk" in
      iphoneos) target=arm64-apple-ios17.0 ;;
      iphonesimulator) target=arm64-apple-ios17.0-simulator ;;
      macosx) target=arm64-apple-macos11.0 ;;
    esac
    dir="$root/$sdk/extensions/vector"
    mkdir -p "$dir"
    sysroot="$(xcrun --sdk "$sdk" --show-sdk-path)"
    for unit in fs trace; do
      xcrun --sdk "$sdk" clang -target "$target" -isysroot "$sysroot" -O2 -fPIC \
        -c "src/native/runtime/src/liboliphaunt_$unit.c" -o "$dir/$unit.o"
      printf '%s\n' "$dir/$unit.o" >> "$dir/objects"
    done
    libtool_path="$(xcrun --sdk "$sdk" --find libtool)"
    archive_mobile_static_extension_objects vector "$dir" "$dir/objects"
  done
  assemble
  assemble --check-current
  xc="$root/result/out/vector/liboliphaunt_extension_vector.xcframework"
  if [ "$build" = second ]; then
    for sdk in iphoneos iphonesimulator macosx; do
      cmp "$work/first/$sdk/extensions/vector/"*.a "$root/$sdk/extensions/vector/"*.a
    done
  fi
  mv "$dir/"*.a "$root/input.a"
  printf 'changed' > "$dir/liboliphaunt_extension_vector.a"
  if assemble --check-current >/dev/null 2>&1; then
    echo 'accepted stale archive input' >&2
    exit 1
  fi
  mv "$root/input.a" "$dir/liboliphaunt_extension_vector.a"
  # Release stripping runs in a fresh process outside the producer's environment.
  env -u ZERO_AR_DATE bash tools/packaging/strip-native-binaries.sh --target ios-xcframework "$xc"
  bun tools/packaging/archive-directory.mts --keep-parent "$xc" "$root/carrier.zip"
  bun tools/packaging/archive-directory.mts "$xc" "$root/carrier.tar.gz"
  bun src/native/runtime/tools/validate-ios-carrier-zips.mts --root "$root"
  if [ "$build" = first ]; then sleep 1; fi
done
cmp "$work/first/carrier.zip" "$work/second/carrier.zip"
cmp "$work/first/carrier.tar.gz" "$work/second/carrier.tar.gz"
unzip -q "$work/first/carrier.zip" -d "$work/consumer"
xcrun --sdk macosx clang "$work/client.c" "$work/consumer/"*.xcframework/macos-arm64/*.a -o "$work/client"
"$work/client"
printf 'precondition(oliphaunt_monotonic_ns() > 0)\n' > "$work/main.swift"
xcrun --sdk macosx swiftc -import-objc-header "$work/probe.h" "$work/main.swift" \
  "$work/consumer/"*.xcframework/macos-arm64/*.a -o "$work/swift-client"
"$work/swift-client"

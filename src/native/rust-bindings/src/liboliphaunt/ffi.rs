use std::ffi::{CString, c_char, c_int, c_uchar, c_void};
use std::mem::ManuallyDrop;
use std::path::{Path, PathBuf};

use libloading::Library;

use crate::error::{Error, Result};

pub(super) const ABI_VERSION: u32 = 12;
pub(super) const CONFIG_EXTERNAL_ROOT_LOCK: u64 = 1 << 0;
pub(super) const ERROR_CAPTURE_CAPACITY: usize = 1024;
/// Positive stream status reserved by ABI 10 for a callback abort after the
/// runtime has independently confirmed the request's ReadyForQuery boundary.
pub(super) const STREAM_CALLBACK_ABORTED_STATUS: c_int = 1;

pub(super) const ENV_OLIPHAUNT: &str = "LIBOLIPHAUNT_PATH";
pub(super) const ENV_INSTALL_DIR: &str = "OLIPHAUNT_INSTALL_DIR";
pub(super) const ENV_EMBEDDED_MODULE_DIR: &str = "OLIPHAUNT_EMBEDDED_MODULE_DIR";
pub(super) const ENV_POSTGRES: &str = "OLIPHAUNT_POSTGRES";
pub(super) const ENV_INITDB: &str = "OLIPHAUNT_INITDB";

#[repr(C)]
pub(super) struct NativeConfig {
    pub(super) abi_version: u32,
    pub(super) pgdata: *const c_char,
    pub(super) runtime_dir: *const c_char,
    pub(super) module_dir: *const c_char,
    pub(super) username: *const c_char,
    pub(super) database: *const c_char,
    pub(super) flags: u64,
    pub(super) startup_args: *const *const c_char,
    pub(super) startup_arg_count: usize,
    pub(super) icu_data_dir: *const c_char,
}

#[repr(C)]
pub(super) struct NativeResponse {
    pub(super) data: *mut c_uchar,
    pub(super) len: usize,
}

#[repr(C)]
pub(super) struct NativeErrorCapture {
    length: u32,
    message: [c_char; ERROR_CAPTURE_CAPACITY],
}

impl NativeErrorCapture {
    pub(super) const fn zeroed() -> Self {
        Self {
            length: 0,
            message: [0; ERROR_CAPTURE_CAPACITY],
        }
    }

    pub(super) fn error_text(&self) -> Option<String> {
        decode_error_text(self.length as usize, &self.message)
    }
}

#[repr(C)]
pub(super) struct NativeRestoreOptions {
    pub(super) abi_version: u32,
    pub(super) destination: *const c_char,
    pub(super) data: *const c_uchar,
    pub(super) len: usize,
}

#[repr(C)]
pub(super) struct NativeRestoreStreamOptions {
    pub abi_version: u32,
    pub destination: *const c_char,
    pub read_callback: unsafe extern "C" fn(*mut c_void, *mut u8, usize, *mut usize) -> c_int,
    pub context: *mut c_void,
}

pub(super) type BackupStreamFn = unsafe extern "C" fn(
    *mut NativeHandle,
    StreamCallbackFn,
    *mut c_void,
    *mut NativeErrorCapture,
) -> c_int;
pub(super) type RestoreStreamFn =
    unsafe extern "C" fn(*const NativeRestoreStreamOptions, *mut NativeErrorCapture) -> c_int;

pub(super) type NativeHandle = c_void;
type InitWithErrorFn = unsafe extern "C" fn(
    *const NativeConfig,
    *mut *mut NativeHandle,
    *mut NativeErrorCapture,
) -> c_int;
type ExecProtocolWithErrorFn = unsafe extern "C" fn(
    *mut NativeHandle,
    *const c_uchar,
    usize,
    *mut NativeResponse,
    *mut NativeErrorCapture,
) -> c_int;
pub(super) type StreamCallbackFn =
    unsafe extern "C" fn(*mut c_void, *const c_uchar, usize) -> c_int;
type ExecProtocolRawStreamWithErrorFn = unsafe extern "C" fn(
    *mut NativeHandle,
    *const c_uchar,
    usize,
    StreamCallbackFn,
    *mut c_void,
    *mut NativeErrorCapture,
) -> c_int;
pub(super) type ProtocolStartCallbackFn = unsafe extern "C" fn(*mut c_void, u64) -> c_int;
type ExecProtocolRawStreamStartedWithErrorFn = unsafe extern "C" fn(
    *mut NativeHandle,
    *const c_uchar,
    usize,
    ProtocolStartCallbackFn,
    *mut c_void,
    StreamCallbackFn,
    *mut c_void,
    *mut NativeErrorCapture,
) -> c_int;
type ExecProtocolExchangeWithErrorFn = unsafe extern "C" fn(
    *mut NativeHandle,
    usize,
    ProtocolStartCallbackFn,
    *mut c_void,
    StreamCallbackFn,
    *mut c_void,
    *mut NativeErrorCapture,
) -> c_int;
type ExecSimpleQueryWithErrorFn = unsafe extern "C" fn(
    *mut NativeHandle,
    *const c_char,
    usize,
    *mut NativeResponse,
    *mut NativeErrorCapture,
) -> c_int;
type CloseFn = unsafe extern "C" fn(*mut NativeHandle) -> c_int;
type DetachWithErrorFn = unsafe extern "C" fn(*mut NativeHandle, *mut NativeErrorCapture) -> c_int;
type CancelFn = unsafe extern "C" fn(*mut NativeHandle) -> c_int;
pub(super) type StreamTokenFn = unsafe extern "C" fn(*mut NativeHandle) -> u64;
pub(super) type FeedStreamFn = unsafe extern "C" fn(
    *mut NativeHandle,
    u64,
    *const c_uchar,
    usize,
    *mut NativeErrorCapture,
) -> c_int;
pub(super) type FinishExchangeFn =
    unsafe extern "C" fn(*mut NativeHandle, u64, *mut NativeErrorCapture) -> c_int;
type CopyLastErrorFn = unsafe extern "C" fn(*mut NativeHandle, *mut c_char, usize) -> usize;
type VersionFn = unsafe extern "C" fn() -> *const c_char;
type FreeResponseFn = unsafe extern "C" fn(*mut NativeResponse);
type BackupWithErrorFn =
    unsafe extern "C" fn(*mut NativeHandle, *mut NativeResponse, *mut NativeErrorCapture) -> c_int;
type RestoreWithErrorFn =
    unsafe extern "C" fn(*const NativeRestoreOptions, *mut NativeErrorCapture) -> c_int;

pub(super) struct NativeSymbols {
    _library: ManuallyDrop<Library>,
    pub(super) logical_generation: unsafe extern "C" fn(*mut NativeHandle) -> u64,
    pub(super) close_if_generation: unsafe extern "C" fn(u64) -> c_int,
    pub(super) init_with_error: InitWithErrorFn,
    pub(super) exec_protocol_with_error: ExecProtocolWithErrorFn,
    pub(super) exec_protocol_raw_stream_with_error: ExecProtocolRawStreamWithErrorFn,
    pub(super) exec_protocol_raw_stream_started_with_error:
        Option<ExecProtocolRawStreamStartedWithErrorFn>,
    pub(super) exec_protocol_exchange_with_error: Option<ExecProtocolExchangeWithErrorFn>,
    pub(super) feed_protocol_stream_wait: Option<FeedStreamFn>,
    pub(super) feed_protocol_exchange: Option<FeedStreamFn>,
    pub(super) finish_protocol_exchange: Option<FinishExchangeFn>,
    pub(super) exec_simple_query_with_error: ExecSimpleQueryWithErrorFn,
    pub(super) cancel: CancelFn,
    pub(super) detach_with_error: DetachWithErrorFn,
    _close: CloseFn,
    copy_last_error: CopyLastErrorFn,
    pub(super) version: VersionFn,
    pub(super) free_response: FreeResponseFn,
    pub(super) backup_with_error: BackupWithErrorFn,
    pub(super) restore_with_error: RestoreWithErrorFn,
}

// SAFETY: NativeSymbols is immutable after load. Function pointers are plain C
// symbols tied to `_library`, and the library is intentionally leaked for the
// process lifetime so those pointers cannot dangle while shared between the SDK
// executor and cancellation paths.
unsafe impl Send for NativeSymbols {}
// SAFETY: See the Send impl. Calling through a symbol still requires the caller
// to provide a valid synchronized handle; this table only shares immutable
// function addresses and the pinned dynamic library ownership.
unsafe impl Sync for NativeSymbols {}

impl NativeSymbols {
    pub(super) fn backup_stream(&self) -> Result<BackupStreamFn> {
        load_symbol(&self._library, b"oliphaunt_backup_stream_with_error\0")
    }

    pub(super) fn restore_stream(&self) -> Result<RestoreStreamFn> {
        load_symbol(&self._library, b"oliphaunt_restore_stream_with_error\0")
    }

    /// Register the app-selected static table before native initialization. The
    /// table is opaque here: its layout remains owned by the canonical C ABI.
    pub(super) fn register_selected_extensions(&self) -> Result<()> {
        type Selected = unsafe extern "C" fn(*mut usize) -> *const c_void;
        type Register = unsafe extern "C" fn(*const c_void, usize) -> c_int;
        const NAME: &[u8] = b"liboliphaunt_selected_static_extensions\0";
        let selected = unsafe { self._library.get::<Selected>(NAME).ok().map(|s| *s) };
        #[cfg(unix)]
        let mut selected = selected;
        #[cfg(target_os = "android")]
        if selected.is_none() {
            // Android packages its selected static archives in this companion
            // library. Keep it resident just like the PostgreSQL library.
            if let Ok(library) = load_native_library(Path::new("liboliphaunt_extensions.so")) {
                selected = unsafe { library.get::<Selected>(NAME).ok().map(|s| *s) };
                let _ = ManuallyDrop::new(library);
            }
        }
        #[cfg(unix)]
        if selected.is_none() {
            let process = libloading::os::unix::Library::this();
            selected = unsafe { process.get::<Selected>(NAME).ok().map(|s| *s) };
        }
        let Some(selected) = selected else {
            return Ok(());
        };
        let mut count = 0;
        let extensions = unsafe { selected(&mut count) };
        if count == 0 {
            return Ok(());
        }
        if extensions.is_null() {
            return Err(Error::Engine(
                "selected native static extension registry returned null extensions".into(),
            ));
        }
        let register: Register =
            load_symbol(&self._library, b"oliphaunt_register_static_extensions\0")?;
        if unsafe { register(extensions, count) } != 0 {
            return Err(Error::Engine(
                self.last_error_text(std::ptr::null_mut())
                    .unwrap_or_else(|| "native static extension registration failed".into()),
            ));
        }
        Ok(())
    }

    pub(super) fn stream_input_symbols(&self) -> Result<(StreamTokenFn, FeedStreamFn)> {
        Ok((
            load_symbol(&self._library, b"oliphaunt_protocol_stream_token\0")?,
            load_symbol(&self._library, b"oliphaunt_feed_protocol_stream\0")?,
        ))
    }

    pub(super) fn load() -> Result<Self> {
        let path = resolve_library_path()?;
        Self::load_path(&path)
    }

    pub(super) fn load_path(path: &Path) -> Result<Self> {
        Self::from_library(load_native_library(path)?)
    }

    pub(super) fn load_current_process() -> Result<Self> {
        #[cfg(unix)]
        {
            Self::from_library(libloading::os::unix::Library::this().into())
        }
        #[cfg(not(unix))]
        {
            Err(Error::InvalidConfig(
                "native library path is required on this platform".into(),
            ))
        }
    }

    fn from_library(library: Library) -> Result<Self> {
        let init_with_error = load_symbol(&library, b"oliphaunt_init_with_error\0")?;
        let exec_protocol_with_error =
            load_symbol(&library, b"oliphaunt_exec_protocol_with_error\0")?;
        let exec_protocol_raw_stream_with_error =
            load_symbol(&library, b"oliphaunt_exec_protocol_raw_stream_with_error\0")?;
        let exec_protocol_raw_stream_started_with_error = load_optional_symbol(
            &library,
            b"oliphaunt_exec_protocol_raw_stream_started_with_error\0",
        );
        let exec_protocol_exchange_with_error =
            load_optional_symbol(&library, b"oliphaunt_exec_protocol_exchange_with_error\0");
        let exec_simple_query_with_error =
            load_symbol(&library, b"oliphaunt_exec_simple_query_with_error\0")?;
        let cancel = load_symbol(&library, b"oliphaunt_cancel\0")?;
        let detach_with_error = load_symbol(&library, b"oliphaunt_detach_with_error\0")?;
        let close = load_symbol(&library, b"oliphaunt_close\0")?;
        let copy_last_error = load_symbol(&library, b"oliphaunt_copy_last_error\0")?;
        let version = load_symbol(&library, b"oliphaunt_version\0")?;
        let free_response = load_symbol(&library, b"oliphaunt_free_response\0")?;
        let backup_with_error = load_symbol(&library, b"oliphaunt_backup_with_error\0")?;
        let restore_with_error = load_symbol(&library, b"oliphaunt_restore_with_error\0")?;
        Ok(Self {
            // liboliphaunt embeds PostgreSQL, which owns process-global runtime
            // state while a backend session is active. Logical SDK close uses
            // oliphaunt_detach; oliphaunt_close remains terminal for the process
            // lifetime. Dropping the dynamic library can invalidate callbacks,
            // signal handlers, or other global runtime pointers that PostgreSQL
            // installed inside the host process.
            logical_generation: load_symbol(&library, b"oliphaunt_logical_generation\0")?,
            close_if_generation: load_symbol(&library, b"oliphaunt_close_if_generation\0")?,
            init_with_error,
            exec_protocol_with_error,
            exec_protocol_raw_stream_with_error,
            exec_protocol_raw_stream_started_with_error,
            exec_protocol_exchange_with_error,
            feed_protocol_stream_wait: load_optional_symbol(
                &library,
                b"oliphaunt_feed_protocol_stream_wait\0",
            ),
            feed_protocol_exchange: load_optional_symbol(
                &library,
                b"oliphaunt_feed_protocol_exchange\0",
            ),
            finish_protocol_exchange: load_optional_symbol(
                &library,
                b"oliphaunt_finish_protocol_exchange\0",
            ),
            exec_simple_query_with_error,
            cancel,
            detach_with_error,
            _close: close,
            copy_last_error,
            version,
            free_response,
            backup_with_error,
            restore_with_error,
            _library: ManuallyDrop::new(library),
        })
    }

    /// Cancel has no `_with_error` ABI entry point. It is synchronous in this
    /// adapter, so copy its same-thread result into one ABI-sized buffer before
    /// returning to the caller. Every other operation uses its own capture.
    pub(super) fn last_error_text(&self, handle: *mut NativeHandle) -> Option<String> {
        let mut message = [0; ERROR_CAPTURE_CAPACITY];
        let length = unsafe { (self.copy_last_error)(handle, message.as_mut_ptr(), message.len()) };
        decode_error_text(length, &message)
    }
}

fn decode_error_text(length: usize, message: &[c_char]) -> Option<String> {
    let bounded_length = length.min(message.len().saturating_sub(1));
    if bounded_length == 0 {
        return None;
    }
    let bytes =
        unsafe { std::slice::from_raw_parts(message.as_ptr().cast::<u8>(), bounded_length) };
    let text_length = bytes
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(bytes.len());
    (text_length != 0).then(|| String::from_utf8_lossy(&bytes[..text_length]).into_owned())
}

fn resolve_library_path() -> Result<PathBuf> {
    if let Some(path) = std::env::var_os(ENV_OLIPHAUNT) {
        return Ok(PathBuf::from(path));
    }
    resolve_library_path_candidates()
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| {
            Error::Engine(format!(
                "native liboliphaunt dynamic library was not found; set {ENV_OLIPHAUNT} or register oliphaunt-build resources; searched {:?}",
                resolve_library_path_candidates()
            ))
        })
}

pub(super) fn resolve_library_path_candidates() -> Vec<PathBuf> {
    let mut candidates = env_path_candidates([ENV_OLIPHAUNT]);
    candidates.extend(
        crate::build_resources::resources_dir_candidates()
            .into_iter()
            .map(|root| {
                root.join("native-runtime")
                    .join("liboliphaunt-native")
                    .join(if cfg!(windows) { "bin" } else { "lib" })
                    .join(libloading::library_filename("oliphaunt"))
            }),
    );
    candidates
}

pub(super) fn env_path_candidates<const N: usize>(names: [&str; N]) -> Vec<PathBuf> {
    names
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect()
}

fn load_native_library(path: &Path) -> Result<Library> {
    #[cfg(unix)]
    {
        use libloading::os::unix::{Library as UnixLibrary, RTLD_GLOBAL, RTLD_NOW};

        let library = unsafe { UnixLibrary::open(Some(path.as_os_str()), RTLD_NOW | RTLD_GLOBAL) }
            .map_err(|err| {
                Error::Engine(format!(
                    "load native liboliphaunt library {}: {err}",
                    path.display()
                ))
            })?;
        Ok(Library::from(library))
    }
    #[cfg(windows)]
    {
        use libloading::os::windows::{
            LOAD_LIBRARY_SEARCH_DEFAULT_DIRS, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
            Library as WindowsLibrary,
        };
        // The packaged DLL imports siblings (including ICU) from the staged
        // bin directory. Include it for this load without changing process PATH.
        let absolute = std::path::absolute(path).map_err(|err| {
            Error::Engine(format!("resolve native library {}: {err}", path.display()))
        })?;
        let flags = LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS;
        let library =
            unsafe { WindowsLibrary::load_with_flags(&absolute, flags) }.map_err(|err| {
                let cause = std::error::Error::source(&err).unwrap_or(&err);
                Error::Engine(format!(
                    "load native liboliphaunt library {}: {cause}",
                    absolute.display()
                ))
            })?;
        Ok(Library::from(library))
    }
    #[cfg(not(any(unix, windows)))]
    {
        let library = unsafe { Library::new(path) }.map_err(|err| {
            Error::Engine(format!(
                "load native liboliphaunt library {}: {err}",
                path.display()
            ))
        })?;
        Ok(library)
    }
}

fn load_symbol<T: Copy>(library: &Library, name: &[u8]) -> Result<T> {
    let symbol = unsafe { library.get::<T>(name) }.map_err(|err| {
        Error::Engine(format!(
            "native liboliphaunt is missing required symbol {}: {err}",
            String::from_utf8_lossy(name).trim_end_matches('\0')
        ))
    })?;
    Ok(*symbol)
}

fn load_optional_symbol<T: Copy>(library: &Library, name: &[u8]) -> Option<T> {
    unsafe { library.get::<T>(name) }.ok().map(|symbol| *symbol)
}

pub(super) fn require_symbol<T>(symbol: Option<T>, name: &str) -> Result<T> {
    symbol.ok_or_else(|| {
        Error::Engine(format!(
            "native liboliphaunt is missing required symbol {name}"
        ))
    })
}

pub(super) fn path_to_cstring(path: &Path, label: &str) -> Result<CString> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;

        CString::new(path.as_os_str().as_bytes())
            .map_err(|_| Error::InvalidConfig(format!("{label} contains an interior NUL")))
    }
    #[cfg(not(unix))]
    {
        let text = path.to_str().ok_or_else(|| {
            Error::InvalidConfig(format!("{label} is not representable as UTF-8"))
        })?;
        CString::new(text)
            .map_err(|_| Error::InvalidConfig(format!("{label} contains an interior NUL")))
    }
}

#[cfg(test)]
mod tests {
    use std::mem::{align_of, offset_of, size_of};

    use super::*;

    #[test]
    fn error_capture_matches_abi_10_layout() {
        assert_eq!(offset_of!(NativeErrorCapture, length), 0);
        assert_eq!(offset_of!(NativeErrorCapture, message), size_of::<u32>());
        assert_eq!(
            size_of::<NativeErrorCapture>(),
            size_of::<u32>() + ERROR_CAPTURE_CAPACITY
        );
        assert_eq!(align_of::<NativeErrorCapture>(), align_of::<u32>());
    }

    #[test]
    fn error_capture_decode_is_zeroed_bounded_and_lossy() {
        let mut capture = NativeErrorCapture::zeroed();
        assert_eq!(capture.error_text(), None);
        assert!(capture.message.iter().all(|byte| *byte == 0));

        capture.length = 5;
        for (slot, byte) in capture.message.iter_mut().zip(b"error") {
            *slot = *byte as c_char;
        }
        assert_eq!(capture.error_text().as_deref(), Some("error"));

        capture.length = u32::MAX;
        capture.message.fill(b'x' as c_char);
        let bounded = capture.error_text().expect("bounded capture text");
        assert_eq!(bounded.len(), ERROR_CAPTURE_CAPACITY - 1);
        assert!(bounded.bytes().all(|byte| byte == b'x'));

        capture.message[2] = 0;
        assert_eq!(capture.error_text().as_deref(), Some("xx"));

        capture.length = 1;
        capture.message[0] = -1_i8 as c_char;
        assert_eq!(capture.error_text().as_deref(), Some("�"));
    }
}

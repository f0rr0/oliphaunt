#ifndef OLIPHAUNT_WIN32_PATH_H
#define OLIPHAUNT_WIN32_PATH_H

/*
 * The host executable owns the ANSI code page. Keep paths UTF-8 in both
 * liboliphaunt and the embedded PostgreSQL port, and use wide OS calls at
 * the boundary. Never change the embedding application's locale.
 */
#include <direct.h>
#include <errno.h>
#include <io.h>
#include <stdlib.h>
#include <windows.h>

/* PostgreSQL's MAXPGPATH is a byte limit. A UTF-8 path cannot need more
 * UTF-16 code units than bytes. Reject overflow and invalid input, never
 * open a substituted or truncated name. */
#define OLIPHAUNT_WIN_PATH_UNITS 1024

static inline int oliphaunt_win_widen(const char *text, wchar_t *out, int capacity) {
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, -1, out, capacity)) {
        return 1;
    }
    errno = GetLastError() == ERROR_INSUFFICIENT_BUFFER ? ENAMETOOLONG : EILSEQ;
    return 0;
}

static inline int oliphaunt_win_utf8(const wchar_t *text, char *out, int capacity) {
    int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text, -1, out, capacity, NULL, NULL);
    if (!size) {
        errno = GetLastError() == ERROR_INSUFFICIENT_BUFFER ? ENAMETOOLONG : EILSEQ;
    }
    return size;
}

#define OLIPHAUNT_WPATH(name, path, failure) \
    wchar_t name[OLIPHAUNT_WIN_PATH_UNITS]; \
    if (!oliphaunt_win_widen(path, name, OLIPHAUNT_WIN_PATH_UNITS)) return failure

static inline char *oliphaunt_win_utf8_dup(const wchar_t *text) {
    int size = oliphaunt_win_utf8(text, NULL, 0);
    if (!size) return NULL;
    char *result = (char *)malloc(size);
    if (result && !oliphaunt_win_utf8(text, result, size)) {
        free(result);
        return NULL;
    }
    return result;
}

static inline char *oliphaunt_win_fullpath(const char *path) {
    OLIPHAUNT_WPATH(input, path, NULL);
    wchar_t full[OLIPHAUNT_WIN_PATH_UNITS];
    DWORD count = GetFullPathNameW(input, OLIPHAUNT_WIN_PATH_UNITS, full, NULL);
    if (count == 0 || count >= OLIPHAUNT_WIN_PATH_UNITS) {
        errno = count == 0 ? EINVAL : ENAMETOOLONG;
        return NULL;
    }
    return oliphaunt_win_utf8_dup(full);
}

static inline char *oliphaunt_win_getcwd(char *out, int size) {
    wchar_t *path = _wgetcwd(NULL, 0);
    if (!path) return NULL;
    if (!out) {
        out = oliphaunt_win_utf8_dup(path);
    } else if (!oliphaunt_win_utf8(path, out, size)) {
        if (errno == ENAMETOOLONG) errno = ERANGE;
        out = NULL;
    }
    free(path);
    return out;
}

static inline int oliphaunt_win_access(const char *path, int mode) {
    OLIPHAUNT_WPATH(wide, path, -1);
    return _waccess(wide, mode);
}

static inline int oliphaunt_win_chdir(const char *path) {
    OLIPHAUNT_WPATH(wide, path, -1);
    return _wchdir(wide);
}

static inline int oliphaunt_win_mkdir(const char *path) {
    OLIPHAUNT_WPATH(wide, path, -1);
    return _wmkdir(wide);
}

static inline int oliphaunt_win_rmdir(const char *path) {
    OLIPHAUNT_WPATH(wide, path, -1);
    return _wrmdir(wide);
}

static inline int oliphaunt_win_unlink(const char *path) {
    OLIPHAUNT_WPATH(wide, path, -1);
    return _wunlink(wide);
}

static inline DWORD oliphaunt_win_attributes(const char *path) {
    OLIPHAUNT_WPATH(wide, path, INVALID_FILE_ATTRIBUTES);
    return GetFileAttributesW(wide);
}

static inline HANDLE oliphaunt_win_create_file(
    const char *path, DWORD access_mode, DWORD share, LPSECURITY_ATTRIBUTES security,
    DWORD disposition, DWORD flags, HANDLE template_file) {
    OLIPHAUNT_WPATH(wide, path, INVALID_HANDLE_VALUE);
    return CreateFileW(wide, access_mode, share, security, disposition, flags, template_file);
}

static inline BOOL oliphaunt_win_move(const char *from, const char *to, DWORD flags) {
    OLIPHAUNT_WPATH(source, from, FALSE);
    OLIPHAUNT_WPATH(destination, to, FALSE);
    return MoveFileExW(source, destination, flags);
}

/* A UTF-16 filename can expand to three bytes per code unit in UTF-8. */
typedef struct OliphauntWinEntry {
    char cFileName[MAX_PATH * 3];
    DWORD dwFileAttributes;
    DWORD dwReserved0;
} OliphauntWinEntry;

static inline BOOL oliphaunt_win_entry(OliphauntWinEntry *entry, const WIN32_FIND_DATAW *data) {
    entry->dwFileAttributes = data->dwFileAttributes;
    entry->dwReserved0 = data->dwReserved0;
    return oliphaunt_win_utf8(data->cFileName, entry->cFileName, sizeof(entry->cFileName)) != 0;
}

static inline HANDLE oliphaunt_win_find_first(const char *pattern, OliphauntWinEntry *entry) {
    OLIPHAUNT_WPATH(wide, pattern, INVALID_HANDLE_VALUE);
    WIN32_FIND_DATAW data;
    HANDLE find = FindFirstFileW(wide, &data);
    if (find != INVALID_HANDLE_VALUE && !oliphaunt_win_entry(entry, &data)) {
        DWORD error = GetLastError();
        FindClose(find);
        SetLastError(error);
        return INVALID_HANDLE_VALUE;
    }
    return find;
}

static inline BOOL oliphaunt_win_find_next(HANDLE find, OliphauntWinEntry *entry) {
    WIN32_FIND_DATAW data;
    return FindNextFileW(find, &data) && oliphaunt_win_entry(entry, &data);
}

#endif

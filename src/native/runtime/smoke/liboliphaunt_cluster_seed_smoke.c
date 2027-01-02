#include "../include/oliphaunt.h"

#include <stdint.h>
#include <stdio.h>
#include <string.h>

static char last_error_buffer[OLIPHAUNT_ERROR_CAPTURE_CAPACITY];

static const char *last_error_message(OliphauntHandle *handle) {
    (void)oliphaunt_copy_last_error(
        handle,
        last_error_buffer,
        sizeof(last_error_buffer));
    return last_error_buffer;
}

static int contains(const OliphauntResponse *response, const char *expected) {
    const size_t expected_len = strlen(expected);
    if (expected_len == 0 || response->data == NULL || response->len < expected_len) {
        return 0;
    }
    for (size_t offset = 0; offset + expected_len <= response->len; offset++) {
        if (memcmp(response->data + offset, expected, expected_len) == 0) {
            return 1;
        }
    }
    return 0;
}

#ifdef _WIN32
#include "../src/liboliphaunt_win32_path.h"

static int probe(int argc, char **argv);

/* Pass UTF-8 to the ABI without changing the host's ANSI code page. */
int wmain(int argc, wchar_t **args) {
    char *argv[6] = {0};
    int result = 2;
    if (argc != 5 && argc != 6) return result;
    printf("Windows host ANSI code page %u\n", GetACP());
    for (int i = 0; i < argc; ++i) {
        argv[i] = oliphaunt_win_utf8_dup(args[i]);
        if (!argv[i]) goto done;
    }
    result = probe(argc, argv);
done:
    for (int i = 0; i < argc; ++i) free(argv[i]);
    return result;
}

static int probe(int argc, char **argv) {
#else
int main(int argc, char **argv) {
#endif
    if (argc != 5 && argc != 6) {
        fprintf(stderr, "usage: %s <pgdata> <runtime-dir> <sql> <expected> [startup-guc]\n", argv[0]);
        return 2;
    }
    const char *startup_args[] = {"-c", argc == 6 ? argv[5] : NULL};
    const OliphauntConfig config = {
        .abi_version = OLIPHAUNT_ABI_VERSION,
        .pgdata = argv[1],
        .runtime_dir = argv[2],
        .username = "postgres",
        .database = "postgres",
        .startup_args = argc == 6 ? startup_args : NULL,
        .startup_arg_count = argc == 6 ? 2 : 0,
    };
    OliphauntHandle *database = NULL;
    if (oliphaunt_init(&config, &database) != 0 || database == NULL) {
        fprintf(stderr, "cluster-seed open failed: %s\n", last_error_message(database));
        return 1;
    }
    OliphauntResponse response = {0};
    const int query_result = oliphaunt_exec_simple_query(
        database,
        argv[3],
        strlen(argv[3]),
        &response);
    const int matched = query_result == 0 && contains(&response, argv[4]);
    if (!matched) {
        fprintf(stderr, "cluster-seed profile probe failed: %s\n", last_error_message(database));
    }
    oliphaunt_free_response(&response);
    if (oliphaunt_close(database) != 0) {
        fprintf(stderr, "cluster-seed close failed: %s\n", last_error_message(NULL));
        return 1;
    }
    return matched ? 0 : 1;
}

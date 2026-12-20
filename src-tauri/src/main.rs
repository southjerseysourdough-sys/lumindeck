// Prevents an extra console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// assert_no_alloc only checks debug builds; its allocator does not exist in release.
#[cfg(all(feature = "alloc-guard", debug_assertions))]
#[global_allocator]
static ALLOCATOR: assert_no_alloc::AllocDisabler = assert_no_alloc::AllocDisabler;

fn main() {
    lumindeck_lib::run();
}

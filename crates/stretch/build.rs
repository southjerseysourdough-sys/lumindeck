use std::path::Path;

fn main() {
    println!("cargo::rerun-if-changed=src/binding.cpp");
    println!("cargo::rerun-if-changed=vendor");

    let mut build = cc::Build::new();
    build
        .cpp(true)
        .std("c++14")
        .file("src/binding.cpp")
        .include(Path::new("vendor"))
        .include(Path::new("vendor/signalsmith-stretch"))
        // Warnings from the vendored headers are not ours to fix.
        .warnings(false)
        .define("_USE_MATH_DEFINES", None);
    if std::env::var_os("CARGO_FEATURE_COUNT_ALLOCS").is_some() {
        build.define("LUMINDECK_COUNT_ALLOCS", None);
    }
    build.compile("lumindeck_stretch");
}

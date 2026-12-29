use std::{env, fs, path::PathBuf, process::Command};

fn main() {
    tauri_build::build();
    if env::var("TARGET") == env::var("HOST")
        && env::var("TARGET").is_ok_and(|t| t.ends_with("-windows-gnu"))
    {
        use_tauri_manifest();
    }
}

// Recent MinGW GCC builds add default-manifest.o even when tauri-build has
// already emitted RT_MANIFEST #1. Keep the compiler's other end files intact.
fn use_tauri_manifest() {
    let linker = env::var_os("RUSTC_LINKER").unwrap_or_else(|| "gcc".into());
    let Ok(output) = Command::new(linker).arg("-dumpspecs").output() else {
        return;
    };
    let specs = String::from_utf8_lossy(&output.stdout);
    let mut lines = specs.lines();
    let Some(endfiles) = lines.find(|s| *s == "*endfile:").and_then(|_| lines.next()) else {
        return;
    };
    let extra = "%{!shared:%:if-exists(default-manifest.o%s)}";
    if endfiles.contains(extra) {
        let path = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("paperlight.specs");
        let spec = format!("*endfile:\n{}\n\n", endfiles.replace(extra, ""));
        fs::write(&path, spec).expect("write MinGW endfile spec");
        println!("cargo:rustc-link-arg=-specs={}", path.display());
    }
}

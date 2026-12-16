use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;

pub(crate) fn acquire_exclusive_lock(path: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    file.try_lock()?;
    Ok(file)
}

pub(crate) fn publish_bytes(path: &Path, bytes: &[u8]) -> anyhow::Result<Option<io::Error>> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("atomic file target has no parent directory"))?;
    #[cfg(unix)]
    let directory = File::open(parent)?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    temporary.write_all(bytes)?;
    #[cfg(unix)]
    replace_unix(temporary, path)?;
    #[cfg(windows)]
    osdl_auth::publish_windows_file(temporary, path, true)?;
    #[cfg(unix)]
    let directory_sync_error = directory.sync_all().err();
    #[cfg(windows)]
    let directory_sync_error = None;
    Ok(directory_sync_error)
}

pub(crate) fn remove_if_exists(path: &Path) -> io::Result<Option<io::Error>> {
    match std::fs::remove_file(path) {
        Ok(()) => {
            #[cfg(unix)]
            let directory_sync_error = match path.parent() {
                Some(parent) => File::open(parent)
                    .and_then(|directory| directory.sync_all())
                    .err(),
                None => None,
            };
            #[cfg(not(unix))]
            let directory_sync_error = None;
            Ok(directory_sync_error)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

#[cfg(unix)]
fn replace_unix(temporary: tempfile::NamedTempFile, path: &Path) -> io::Result<()> {
    temporary.as_file().sync_all()?;
    temporary.persist(path).map_err(|error| error.error)?;
    Ok(())
}

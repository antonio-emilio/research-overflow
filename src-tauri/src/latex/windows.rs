//! Launch only a fixed TeX tool in an ephemeral, capability-free AppContainer.
//! Never grant access to the workspace or silently retry outside isolation.
use super::{files, CANCEL, MB, TOOLS};
use crate::workspace::{error, native_path, Result};
use std::{
    fs::{self, File},
    io::{Read, Seek},
    mem::{size_of, size_of_val},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::{Path, PathBuf},
    process::Command,
    ptr::{null, null_mut},
    sync::atomic::Ordering,
    time::Instant,
};
use windows_sys::Win32::{
    Foundation::*,
    Security::{Authorization::*, Isolation::*, *},
    Storage::FileSystem::{
        DELETE, FILE_DELETE_CHILD, FILE_GENERIC_EXECUTE, FILE_GENERIC_READ, FILE_GENERIC_WRITE,
    },
    System::{JobObjects::*, Threading::*},
};

pub fn binary(runtime: &Path, tool: &str) -> PathBuf {
    let name = format!("{tool}.exe");
    ["bin/windows", "bin/win32", "miktex/bin/x64", "bin", ""]
        .iter()
        .map(|suffix| runtime.join(suffix).join(&name))
        .find(|p| p.is_file())
        .unwrap_or_else(|| runtime.join("bin/windows").join(name))
}
pub fn system_runtime() -> PathBuf {
    // Do not execute a compiler from PATH or from the current project.
    let mut roots = Vec::new();
    if let Ok(entries) = fs::read_dir(r"C:\texlive") {
        roots.extend(entries.flatten().map(|e| e.path()).filter(|p| {
            p.file_name()
                .is_some_and(|v| v.to_string_lossy().parse::<u16>().is_ok())
        }));
        roots.sort();
        roots.reverse();
    }
    if let Some(p) = std::env::var_os("ProgramFiles") {
        roots.push(PathBuf::from(p).join("MiKTeX"))
    }
    roots
        .into_iter()
        .find(|p| binary(p, "pdflatex").is_file())
        .unwrap_or_else(|| PathBuf::from(r"C:\texlive"))
}
pub(super) fn sandbox(
    runtime: &Path,
    work: &Path,
    cwd: &Path,
    tool: &str,
    _seconds: u64,
    memory: u64,
) -> Result<Command> {
    let bin = native_path(&binary(runtime, tool));
    if !TOOLS.contains(&tool) || !bin.is_absolute() || !bin.is_file() {
        return Err(format!("Missing compiler or tool: {tool}"));
    }
    let mut cmd = Command::new(bin);
    cmd.current_dir(work.join(cwd))
        .env("LIMIT_MB", memory.to_string());
    Ok(cmd)
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn checked(ok: i32) -> Result<()> {
    if ok == 0 {
        Err(format!(
            "Windows isolation failed: {}",
            std::io::Error::last_os_error()
        ))
    } else {
        Ok(())
    }
}
fn win(code: u32) -> Result<()> {
    if code == 0 {
        Ok(())
    } else {
        Err(error(std::io::Error::from_raw_os_error(code as i32)))
    }
}
struct Profile(Vec<u16>, PSID);
impl Drop for Profile {
    fn drop(&mut self) {
        unsafe {
            FreeSid(self.1);
            DeleteAppContainerProfile(self.0.as_ptr());
        }
    }
}
struct Attributes(LPPROC_THREAD_ATTRIBUTE_LIST);
impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.0) }
    }
}
struct Allocation(HLOCAL);
impl Drop for Allocation {
    fn drop(&mut self) {
        unsafe {
            LocalFree(self.0);
        }
    }
}
fn allow_work(folder: &Path, sid: PSID) -> Result<()> {
    let path = wide(folder.to_str().ok_or("Invalid build directory")?);
    let mut old = null_mut();
    let mut desc = null_mut();
    let mut acl = null_mut();
    // SetNamedSecurityInfo propagates inheritable entries to the staged files.
    unsafe {
        win(GetNamedSecurityInfoW(
            path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            &mut old,
            null_mut(),
            &mut desc,
        ))?;
        let _desc = Allocation(desc);
        let mut grant = EXPLICIT_ACCESS_W::default();
        grant.grfAccessPermissions = FILE_GENERIC_READ
            | FILE_GENERIC_WRITE
            | FILE_GENERIC_EXECUTE
            | DELETE
            | FILE_DELETE_CHILD;
        grant.grfAccessMode = GRANT_ACCESS;
        grant.grfInheritance = OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE;
        grant.Trustee.TrusteeForm = TRUSTEE_IS_SID;
        grant.Trustee.ptstrName = sid.cast();
        win(SetEntriesInAclW(1, &grant, old, &mut acl))?;
        let _acl = Allocation(acl.cast());
        win(SetNamedSecurityInfoW(
            path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            acl,
            null_mut(),
        ))
    }
}

// Kpathsea enumerates every parent of a path to expand short names. Give
// it a drive root for each permitted tree instead of granting list access
// on the user's profile, the system drive or any other ancestor.
struct Drive {
    name: Vec<u16>,
    target: Vec<u16>,
    root: PathBuf,
}

impl Drive {
    fn mount(path: &Path) -> Result<Self> {
        use windows_sys::Win32::Storage::FileSystem::*;
        let target = wide(native_path(path).to_str().ok_or("Invalid local path")?);
        let occupied = unsafe { GetLogicalDrives() };
        if occupied == 0 {
            return Err(error(std::io::Error::last_os_error()));
        }
        for letter in (b'D'..=b'Z').rev() {
            if occupied & (1 << (letter - b'A')) != 0 {
                continue;
            }
            let label = format!("{}:", letter as char);
            let name = wide(&label);
            if unsafe { DefineDosDeviceW(DDD_NO_BROADCAST_SYSTEM, name.as_ptr(), target.as_ptr()) }
                != 0
            {
                return Ok(Self {
                    name,
                    target,
                    root: PathBuf::from(format!("{label}\\")),
                });
            }
        }
        Err("No temporary drive letter available for isolated TeX".into())
    }
}
impl Drop for Drive {
    fn drop(&mut self) {
        use windows_sys::Win32::Storage::FileSystem::*;
        unsafe {
            DefineDosDeviceW(
                DDD_NO_BROADCAST_SYSTEM | DDD_REMOVE_DEFINITION | DDD_EXACT_MATCH_ON_REMOVE,
                self.name.as_ptr(),
                self.target.as_ptr(),
            );
        }
    }
}

pub(super) fn execute(
    cmd: Command,
    work: &Path,
    deadline: Instant,
    cancellable: bool,
) -> Result<(bool, String)> {
    files(work)?;
    let root = std::env::var("SystemRoot").map_err(error)?;
    static MOUNTS: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = MOUNTS.lock().map_err(error)?;
    let executable = Path::new(cmd.get_program());
    let folder = executable.parent().ok_or("Missing compiler directory")?;
    let runtime = folder
        .ancestors()
        .find(|p| p.file_name().is_some_and(|n| n == "bin"))
        .and_then(Path::parent)
        .filter(|p| p.parent().is_some())
        .unwrap_or(folder);
    let tex = Drive::mount(runtime)?;
    let temp = Drive::mount(work)?;
    let executable = tex
        .root
        .join(executable.strip_prefix(runtime).map_err(error)?);
    let program = executable.to_str().ok_or("Invalid compiler path")?;
    let bin = executable.parent().unwrap().display();
    let working = temp.root.join(
        cmd.get_current_dir()
            .unwrap()
            .strip_prefix(work)
            .map_err(error)?,
    );
    let cwd = wide(working.to_str().ok_or("Invalid working directory")?);
    let mut args = Vec::new();
    for arg in std::iter::once(executable.as_os_str()).chain(cmd.get_args()) {
        let s = arg.to_str().ok_or("Invalid TeX argument")?;
        if s.contains(['"', '\0']) || s.ends_with('\\') {
            return Err("Invalid TeX argument".into());
        }
        args.push(format!("\"{s}\""));
    }
    let mut line = wide(&args.join(" "));
    let program = wide(program);
    let memory = cmd
        .get_envs()
        .find(|(k, _)| *k == "LIMIT_MB")
        .and_then(|(_, v)| v?.to_str()?.parse::<usize>().ok())
        .ok_or("Missing job limit")?;
    let dir = temp.root.display();
    let mut env:Vec<u16>=format!("APPDATA={dir}\0HOME={dir}\0LOCALAPPDATA={dir}\0MKTEXFMT=0\0MKTEXPK=0\0openin_any=p\0openout_any=p\0PATH={bin};{root}\\System32\0shell_escape=f\0SystemRoot={root}\0TEMP={dir}\0TEXMFVAR={dir}\0TMP={dir}\0USERPROFILE={dir}\0WINDIR={root}\0\0").encode_utf16().collect();
    let mut log = tempfile::tempfile().map_err(error)?;
    let input = File::open("NUL").map_err(error)?;
    let name = wide(&format!("ResearchStudio.{}", uuid::Uuid::new_v4().simple()));
    let mut sid = null_mut();
    // Win32 borrows all attribute values until CreateProcess returns. Keep the
    // backing buffers, SID and handles alive through process creation.
    unsafe {
        let status = CreateAppContainerProfile(
            name.as_ptr(),
            name.as_ptr(),
            name.as_ptr(),
            null(),
            0,
            &mut sid,
        );
        if status < 0 {
            return Err(format!("Cannot create AppContainer ({status:#x})"));
        }
        let _profile = Profile(name, sid);
        allow_work(work, sid)?;
        let caps = SECURITY_CAPABILITIES {
            AppContainerSid: sid,
            ..Default::default()
        };
        let job = CreateJobObjectW(null(), null());
        if job.is_null() {
            return Err(error(std::io::Error::last_os_error()));
        }
        let job = OwnedHandle::from_raw_handle(job);
        let jobs = [job.as_raw_handle()];
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_JOB_MEMORY
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        limits.BasicLimitInformation.ActiveProcessLimit = 16;
        limits.JobMemoryLimit = memory * MB as usize;
        checked(SetInformationJobObject(
            jobs[0],
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of_val(&limits) as u32,
        ))?;
        let handles = [input.as_raw_handle(), log.as_raw_handle()];
        for h in handles {
            checked(SetHandleInformation(
                h,
                HANDLE_FLAG_INHERIT,
                HANDLE_FLAG_INHERIT,
            ))?
        }
        let mut bytes = 0;
        InitializeProcThreadAttributeList(null_mut(), 3, 0, &mut bytes);
        if bytes == 0 {
            return Err(error(std::io::Error::last_os_error()));
        }
        let mut buf = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        let list = buf.as_mut_ptr().cast();
        checked(InitializeProcThreadAttributeList(list, 3, 0, &mut bytes))?;
        let _attrs = Attributes(list);
        for (kind, ptr, len) in [
            (
                PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                (&raw const caps).cast(),
                size_of_val(&caps),
            ),
            (
                PROC_THREAD_ATTRIBUTE_JOB_LIST,
                jobs.as_ptr().cast(),
                size_of_val(&jobs),
            ),
            (
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                handles.as_ptr().cast(),
                size_of_val(&handles),
            ),
        ] {
            checked(UpdateProcThreadAttribute(
                list,
                0,
                kind as usize,
                ptr,
                len,
                null_mut(),
                null(),
            ))?
        }
        let mut info = STARTUPINFOEXW::default();
        info.StartupInfo.cb = size_of_val(&info) as u32;
        info.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        info.StartupInfo.hStdInput = handles[0];
        info.StartupInfo.hStdOutput = handles[1];
        info.StartupInfo.hStdError = handles[1];
        info.lpAttributeList = list;
        let mut process = PROCESS_INFORMATION::default();
        checked(CreateProcessW(program.as_ptr(),line.as_mut_ptr(),null(),null(),1,
            EXTENDED_STARTUPINFO_PRESENT|CREATE_NO_WINDOW|CREATE_UNICODE_ENVIRONMENT,
            env.as_mut_ptr().cast(),cwd.as_ptr(),&info.StartupInfo,&mut process))
            .map_err(|e|format!("{e}. Check that the TeX installation permits read and execute access for AppContainers."))?;
        CloseHandle(process.hThread);
        let child = OwnedHandle::from_raw_handle(process.hProcess);
        loop {
            match WaitForSingleObject(child.as_raw_handle(), 100) {
                WAIT_OBJECT_0 => break,
                WAIT_TIMEOUT => {}
                _ => return Err(error(std::io::Error::last_os_error())),
            }
            if cancellable && CANCEL.load(Ordering::SeqCst) {
                return Err("Compilation cancelled".into());
            }
            if Instant::now() >= deadline {
                return Err("Compilation timed out".into());
            }
            if log.metadata().map_err(error)?.len() > 8 * MB || files(work).is_err() {
                return Err("Build output limit exceeded".into());
            }
        }
        let mut code = 0;
        checked(GetExitCodeProcess(child.as_raw_handle(), &mut code))?;
        drop(job);
        files(work)?;
        log.rewind().map_err(error)?;
        let mut bytes = Vec::new();
        log.take(8 * MB).read_to_end(&mut bytes).map_err(error)?;
        let output = String::from_utf8_lossy(&bytes)
            .replace('\\', "/")
            .replace(&dir.to_string().replace('\\', "/"), "/work/");
        Ok((code == 0, output))
    }
}

# Linux installation

Install a built Debian package with `sudo apt install /path/to/research-studio.deb`. Launch Research Studio from the application menu. To remove it, run `sudo apt remove research-studio`. Your workspaces are stored in folders you select.

To use a built AppImage, make the image executable with `chmod +x /path/to/Research.Studio.AppImage` and open it. If FUSE is unavailable, launch it with `APPIMAGE_EXTRACT_AND_RUN=1 /path/to/Research.Studio.AppImage`. To add it to the menu, create a desktop entry under `~/.local/share/applications/research-studio.desktop` with an absolute `Exec` path to the AppImage.

```ini
[Desktop Entry]
Type=Application
Name=Research Studio
Exec=/absolute/path/Research.Studio.AppImage
Terminal=false
Categories=Education;
```

Remove the AppImage and its desktop entry to uninstall that form. The production application requires no Node.js or Rust installation. Install Git separately to use source control. For offline backup and restoration see [workspace data](DATA_FORMAT.md).

## Open an existing folder or Git repository

Select the workspace root in **Open workspace**. If the folder does not contain `.researchstudio/workspace.yaml`, Research Studio asks before setting it up. It adds the workspace folders and a cache ignore rule while preserving existing research files.

For a plain Git repository, select **Set up as a workspace if needed** in **Clone workspace**, and choose a parent directory for the clone. The app configures the new copy locally and leaves the source repository unchanged.

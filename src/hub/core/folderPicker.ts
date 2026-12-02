import { execFile } from 'child_process';

// The folder window Windows itself uses (the modern Explorer-style one with the sidebar and search), not the old tree box.
// It is the system's IFileOpenDialog in "pick folders" mode, called from PowerShell. Prints the chosen folder, or nothing if cancelled.
export const PICK_FOLDER_SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class EltFolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem { void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv); void GetParent(out IShellItem ppsi); void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string name); void GetAttributes(uint mask, out uint attrs); void Compare(IShellItem psi, uint hint, out int order); }
  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint c, IntPtr t); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i); void Advise(IntPtr p, out uint c); void Unadvise(uint c);
    void SetOptions(uint o); void GetOptions(out uint o); void SetDefaultFolder(IShellItem s); void SetFolder(IShellItem s); void GetFolder(out IShellItem s); void GetCurrentSelection(out IShellItem s);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string n); void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string n);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string t); void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string t); void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string t);
    void GetResult(out IShellItem s);
  }
  public static string Pick(string title) {
    var d = (IFileOpenDialog)new FileOpenDialog();
    uint o; d.GetOptions(out o); d.SetOptions(o | 0x20 | 0x40 | 0x800); // pick folders, real file system folders only, path must exist
    d.SetTitle(title); d.SetOkButtonLabel("Choose folder");
    if (d.Show(IntPtr.Zero) != 0) return "";
    IShellItem item; d.GetResult(out item);
    string path; item.GetDisplayName(0x80058000, out path); // the file system path
    return path;
  }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[EltFolderPicker]::Pick('Choose a folder for your ELT Bot library')
`;

const encoded = (script: string): string => Buffer.from(script, 'utf16le').toString('base64');

export const pickFolder = (): Promise<string> => new Promise((resolve, reject) =>
  execFile('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', encoded(PICK_FOLDER_SCRIPT)], { timeout: 10 * 60_000, windowsHide: true }, (error, stdout) =>
    (error ? reject(new Error('Windows could not show the folder window')) : resolve(stdout.trim()))));

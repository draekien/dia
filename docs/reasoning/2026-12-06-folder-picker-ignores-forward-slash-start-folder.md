# The Windows folder picker ignores a start folder written with forward slashes

**Date:** 2026-12-06

## Context

The projects folder (the `projects-folder` design spec (deleted, in git history)) is passed to `dialog.showOpenDialog` as `defaultPath`. In the running app on Windows 11 (Electron 45.0.0), with the projects folder stored as `C:/Users/William/dia-verify/media`, Add project opened the picker at `C:\Users\William\dia-verify\fixture`, the folder the user had last selected in a picker. With the same folder stored as `C:\Users\William\dia-verify\media`, the picker opened at `media`. The folder existed in both runs, so the existence check in `wireChooseDirectory` passed it through both times.

## Reasoning / Learning

Electron's Windows dialog passes `defaultPath`, unchanged, to `SHCreateItemFromParsingName` and calls `IFileDialog::SetFolder` only when that call succeeds (`shell/browser/ui/file_dialog_win.cc` lines 79-89 at tag `v45.0.0`):

```cpp
HRESULT hr = SHCreateItemFromParsingName(directory.c_str(), nullptr, IID_PPV_ARGS(&folder_item));
if (SUCCEEDED(hr))
  dialog->SetFolder(folder_item);
```

`SetFolder` "overrides any "most recently used" folder" ([IFileDialog::SetFolder](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ifiledialog-setfolder)). When `SetFolder` is not called, the dialog opens at its most recently used folder. The [SHCreateItemFromParsingName](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-shcreateitemfromparsingname) page does not say whether it accepts forward slashes; that it fails on them is inferred from the observation above, not documented. Electron's [dialog](https://www.electronjs.org/docs/latest/api/dialog) page says nothing about slash direction.

The failure is silent: Electron reports no error, and the picker opens at a plausible folder.

## Implication

Resolve every directory passed as `defaultPath` to a platform path first. `wireChooseDirectory` returns `Path.resolve(path)` from `existingDirectory`, as `wireRevealPath` does before `shell.showItemInFolder`; `window-ipc.test.ts` covers it with "opens the folder picker in a start folder written with forward slashes as the platform path". When checking in the app that a picker opens in a given folder, store a folder other than the one last selected, or the most recently used folder hides the failure.

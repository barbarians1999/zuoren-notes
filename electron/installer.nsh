!define PDF_THUMBNAIL_CLSID "{6E8C2D41-9B53-4E7A-A142-3C9F7B6D2E15}"
!define PDF_THUMBNAIL_SHELLEX "{E357FCCD-A995-4576-B01F-234630154E96}"
!define PDF_THUMBNAIL_ASM "ZuorenPdfThumbnailHandler, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null"

!macro customInstall
  SetRegView 64
  DetailPrint "Registering Windows File Explorer PDF thumbnail handler..."

  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}" "" "Zuoren Notes PDF Thumbnail Handler"
  WriteRegDWORD SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}" "DisableProcessIsolation" 1
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}\InprocServer32" "" "mscoree.dll"
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}\InprocServer32" "ThreadingModel" "Both"
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}\InprocServer32" "Class" "ZuorenNotes.PdfThumbnailHandler"
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}\InprocServer32" "Assembly" "${PDF_THUMBNAIL_ASM}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}\InprocServer32" "RuntimeVersion" "v4.0.30319"
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}\InprocServer32" "CodeBase" "file:///$INSTDIR\resources\app.asar.unpacked\electron\native\ZuorenPdfThumbnailHandler.dll"

  WriteRegStr SHELL_CONTEXT "Software\Classes\.pdf\ShellEx\${PDF_THUMBNAIL_SHELLEX}" "" "${PDF_THUMBNAIL_CLSID}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\ZuorenNotes.PDF\ShellEx\${PDF_THUMBNAIL_SHELLEX}" "" "${PDF_THUMBNAIL_CLSID}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\ZuorenNotes.exe\ShellEx\${PDF_THUMBNAIL_SHELLEX}" "" "${PDF_THUMBNAIL_CLSID}"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  SetRegView 64

  DeleteRegKey SHELL_CONTEXT "Software\Classes\CLSID\${PDF_THUMBNAIL_CLSID}"

  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.pdf\ShellEx\${PDF_THUMBNAIL_SHELLEX}" ""
  ${if} $0 == "${PDF_THUMBNAIL_CLSID}"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\.pdf\ShellEx\${PDF_THUMBNAIL_SHELLEX}"
  ${endIf}

  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\ZuorenNotes.PDF\ShellEx\${PDF_THUMBNAIL_SHELLEX}" ""
  ${if} $0 == "${PDF_THUMBNAIL_CLSID}"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\ZuorenNotes.PDF\ShellEx\${PDF_THUMBNAIL_SHELLEX}"
  ${endIf}

  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\Applications\ZuorenNotes.exe\ShellEx\${PDF_THUMBNAIL_SHELLEX}" ""
  ${if} $0 == "${PDF_THUMBNAIL_CLSID}"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\ZuorenNotes.exe\ShellEx\${PDF_THUMBNAIL_SHELLEX}"
  ${endIf}

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

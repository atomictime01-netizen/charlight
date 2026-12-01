# Security

## Reporting a problem

Please do not open a public issue for a security problem. Go to the [Security tab](https://github.com/atomictime01-netizen/charlight/security), choose **Report a vulnerability**, and describe:

- what happens, and what someone could do with it
- the steps, file or link that shows it
- your browser and version

If that button is not there, open an issue that only says you would like to report something privately, with no details.

This is a small volunteer project, so there is no bounty and no guaranteed response time. Reports are read and taken seriously.

## Supported versions

Only the current `main` branch, which is the version at https://charlight.vercel.app, gets fixes.

## What matters most here

Charlight is a static site with no server or accounts, and it opens files and links from strangers. The most useful reports are about:

- an uploaded file that runs code, or sends data anywhere
- a share link or embed that runs code, or breaks out of its limits
- a downloaded code file that does something other than draw its object
- a crafted file, such as a zip or Blender file, that crashes the browser

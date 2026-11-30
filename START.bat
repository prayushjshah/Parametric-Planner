@echo off
cd /d "%~dp0"
start "" http://localhost:8767/
python tools\serve.py 8767

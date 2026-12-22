@echo off
setlocal
call "%~1\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
set "PATH=%CUDA_PATH%\bin;%~1\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
set "TELA_CODEC_GAZER_ROOT="
set "H3_CODEC_GAZER_ROOT="
set "H3_DATA="
"%~2" -S src\native -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CUDA_ARCHITECTURES=%~3 -DTELA_TESTS=OFF -DTELA_WARNINGS_AS_ERRORS=OFF || exit /b 1
"%~2" --build build --target tela-cli -j 6
exit /b %errorlevel%

"""Builds the Android project from the website files. Run inside android-app/, after `npm ci`.
   `python3 prepare.py web` copies the site; `python3 prepare.py android` adjusts the generated project."""
import glob, os, re, shutil, sys
from PIL import Image

def version():
    return re.search(r'VERSION="([\d.]+)"', open("../index.html").read()).group(1)

def web():
    os.makedirs("www", exist_ok=True)
    for name in ["index.html", "icon-192.png", "icon-512.png"]:
        shutil.copy("../" + name, "www/" + name)

def sub(path, old, new):
    text = open(path).read()
    assert old in text, f"{path}: expected {old!r}"
    open(path, "w").write(text.replace(old, new, 1))

def android():
    res = "android/app/src/main/res/"
    icon = Image.open("../icon-512.png").convert("RGB")
    for path in glob.glob(res + "mipmap-*/*.png"):
        icon.resize(Image.open(path).size, Image.LANCZOS).save(path)
    for path in glob.glob(res + "drawable*/splash.png"):
        size = Image.open(path).size
        screen = Image.new("RGB", size, "#16161a")
        side = min(size) * 2 // 5
        screen.paste(icon.resize((side, side), Image.LANCZOS), ((size[0] - side) // 2, (size[1] - side) // 2))
        screen.save(path)
    sub(res + "values/ic_launcher_background.xml", "#FFFFFF", "#1C1D26")
    sub(res + "values/styles.xml", '<item name="android:background">@null</item>',
        '<item name="android:background">@null</item>\n        <item name="android:windowBackground">@android:color/black</item>')
    gradle = "android/app/build.gradle"
    sub(gradle, "versionCode 1", "versionCode " + os.environ.get("BUILD_NUMBER", "1"))
    sub(gradle, 'versionName "1.0"', f'versionName "{version()}"')
    sub(gradle, "    buildTypes {", """    signingConfigs {
        release {
            storeFile file(System.getenv("KEYSTORE_FILE") ?: "missing")
            storePassword System.getenv("KEYSTORE_PASSWORD")
            keyAlias "cinema"
            keyPassword System.getenv("KEYSTORE_PASSWORD")
        }
    }
    buildTypes {""")
    sub(gradle, "minifyEnabled true", "signingConfig signingConfigs.release\n            minifyEnabled false")

{"web": web, "android": android, "version": lambda: print(version())}[sys.argv[1]]()

# Get LeafCheck on your Android phone (about 10 minutes, free)

The app runs entirely on the phone: no server and no internet needed. The model is bundled inside the app.
I could not build the .apk in my workspace (the Android SDK download is blocked there), so GitHub builds it for you.

## 1. Build the APK on GitHub
1. Make a free account at github.com and click **New repository**. Name it `leafcheck-app` and keep it Private.
2. Unzip this project. On the new repo page choose **uploading an existing file** and drag in everything inside the unzipped folder
   (including the `android`, `www` and `.github` folders). Click **Commit changes**.
   - Hidden folders sometimes do not upload. If `.github` is missing, click **Add file > Create new file**, type
     `.github/workflows/build-apk.yml` as the name, and paste the contents of `BUILD-APK-WORKFLOW.yml`.
3. Open the **Actions** tab. A run called "Build LeafCheck APK" starts by itself (or click it, then **Run workflow**). It takes about 5-8 minutes.
4. When it shows a green tick, open the run and download **LeafCheck-apk** from "Artifacts". Unzip it to get `app-debug.apk`.

## 2. Install on your phone
1. Send `app-debug.apk` to your phone (Drive, WhatsApp to yourself, USB, email).
2. Tap it. Android will ask to allow "Install unknown apps" for the app you opened it from. Allow it, then Install.
   If Play Protect warns, choose "Install anyway". It is a personal debug build that is not from the Play Store.
3. Open **LeafCheck**. The first camera tap asks for camera permission. Allow it.

## 3. Add your trained model (until you do this, results are labelled DEMO)
1. Train with `training/train_plant_classifier.py` on Kaggle (steps are in the chat / README of the original project).
2. Put `plant.onnx` and `labels.json` into the `www/model/` folder of the GitHub repo (**Add file > Upload files**).
3. Commit. GitHub rebuilds the APK automatically. Download and install the new one over the old one.

If your model is an Ultralytics YOLO classifier (from `best.pt`), also replace `www/model/config.json` with:
`{ "size": 224, "mean": [0,0,0], "std": [1,1,1], "softmax": false, "minConfidence": 0.6 }`

## Notes
- Android only. An iPhone cannot install an .apk. For iPhone, host the `www` folder on any HTTPS site and use Share > Add to Home Screen.
- App id is `com.example.leafcheck` in `capacitor.config.json`. Change it before ever publishing to the Play Store; it cannot change afterwards.
- Photos never leave the phone. Scan history is stored on the phone only.
- Results are automated estimates, not a professional diagnosis.

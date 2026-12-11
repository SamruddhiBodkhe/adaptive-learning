import os
import threading

from flask import Flask, jsonify, request, send_from_directory
import joblib
from flask_cors import CORS

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODEL_REPO = "SamruddhiBodkhe/adaptive-learning-model"
app = Flask(__name__)
CORS(app)

_lock = threading.Lock()
label_encoder_current_difficulty = None
label_encoder_next_difficulty = None
model = None


def _is_real_artifact(path):
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        return False
    with open(path, "rb") as handle:
        header = handle.read(80)
    return not header.startswith(b"version https://git-lfs.github.com/spec/v1")


def _artifact_path(filename):
    local_path = os.path.join(BASE_DIR, filename)
    if _is_real_artifact(local_path):
        return local_path
    from huggingface_hub import hf_hub_download

    return hf_hub_download(repo_id=MODEL_REPO, filename=filename, local_dir=BASE_DIR)


def load_artifacts():
    global label_encoder_current_difficulty, label_encoder_next_difficulty, model
    if model is not None:
        return
    with _lock:
        if model is not None:
            return
        label_encoder_current_difficulty = joblib.load(_artifact_path("label_encoder_current.pkl"))
        label_encoder_next_difficulty = joblib.load(_artifact_path("label_encoder_next.pkl"))
        model = joblib.load(_artifact_path("question_difficulty_model.pkl"))


threading.Thread(target=load_artifacts, daemon=True).start()


@app.route("/")
def home():
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/<path:filename>")
def site_files(filename):
    return send_from_directory(BASE_DIR, filename)


@app.route("/predict", methods=["POST"])
def predict():
    try:
        load_artifacts()
        data = request.get_json()
        print("Received data:", data)

        answer = data.get("answer")
        if answer is None:
            answer = data.get("result")
        time_taken = data.get("timeTaken")
        current_difficulty = data.get("currentDifficulty")

        if current_difficulty not in label_encoder_current_difficulty.classes_:
            print(f"Warning: '{current_difficulty}' is not recognized. Defaulting to 'Medium'.")
            current_difficulty = "Medium"

        current_difficulty_encoded = label_encoder_current_difficulty.transform([current_difficulty])[0]
        features = [[answer, time_taken, current_difficulty_encoded]]
        prediction = model.predict(features)
        predicted_difficulty = label_encoder_next_difficulty.inverse_transform(prediction)

        print("Predicted difficulty:", predicted_difficulty[0])
        return jsonify(predicted_difficulty[0])
    except Exception as e:
        print("Error:", e)
        return jsonify({"error": "Internal server error"}), 500


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 7860))
    app.run(host="0.0.0.0", port=port)

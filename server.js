const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const { load } = require('@tensorflow/tfjs-node');  // If your model is TensorFlow-based
const joblib = require('joblib');  // To load model if saved using joblib in Python
const app = express();
const port = 5000;

// Enable CORS to allow cross-origin requests from the frontend
app.use(cors());

// Parse incoming JSON requests
app.use(bodyParser.json());

// Load your model and label encoder (assuming you're using joblib or similar format)
let model;
let labelEncoder;

// Load the trained model and label encoder from saved files
(async () => {
    try {
        // TensorFlow.js Model Load (if the model is TensorFlow-based)
        model = await load('path/to/your/model.json');  // Path to your TensorFlow model
        labelEncoder = joblib.load('path/to/label_encoder.pkl');  // Load the label encoder (if needed)
    } catch (err) {
        console.error("Error loading model or label encoder:", err);
    }
})();

// API route to predict the next question difficulty
app.post('/predict', async (req, res) => {
    try {
        // Parse input data
        const { answer, timeTaken, currentDifficulty } = req.body;

        // Validate input
        if (!answer || timeTaken === undefined || !currentDifficulty) {
            return res.status(400).json({ error: 'Missing required fields (answer, timeTaken, currentDifficulty)' });
        }

        // Handle unseen difficulty labels: Default to 'medium' if the label is not known
        let currentDifficultyEncoded;
        try {
            currentDifficultyEncoded = labelEncoder.transform([currentDifficulty])[0];
        } catch (e) {
            console.error(`Error encoding difficulty: ${e}. Defaulting to 'medium'`);
            currentDifficultyEncoded = labelEncoder.transform(['medium'])[0];  // Fallback to 'medium'
        }

        // Prepare feature vector for prediction
        const features = [answer, timeTaken, currentDifficultyEncoded];

        // Make prediction (assuming model uses the same format for prediction)
        const prediction = await model.predict(features);  // Adjust the model's input format as per your needs
        const predictedDifficulty = labelEncoder.inverse_transform([prediction])[0];

        // Return the prediction as a JSON response
        res.json({ predictedDifficulty });
    } catch (error) {
        console.error('Error processing prediction request:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Start the server
app.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}`);
});

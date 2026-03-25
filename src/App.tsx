/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState, useCallback, ChangeEvent } from 'react';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { motion, AnimatePresence } from 'motion/react';
import { Camera, CameraOff, Eye, Volume2, VolumeX, Settings, Info, Music, Upload, Play, Check, X, User, Activity, ScanFace } from 'lucide-react';

// Eye landmark indices for MediaPipe Face Landmarker
const LEFT_EYE_TOP = 386;
const LEFT_EYE_BOTTOM = 374;
const RIGHT_EYE_TOP = 159;
const RIGHT_EYE_BOTTOM = 145;
const LEFT_IRIS_CENTER = 468;
const RIGHT_IRIS_CENTER = 473;

type SoundType = 'beep' | 'high' | 'pulse' | 'custom';

interface PredefinedSound {
  id: SoundType;
  name: string;
  description: string;
}

const PREDEFINED_SOUNDS: PredefinedSound[] = [
  { id: 'beep', name: 'Default Beep', description: 'Standard alert tone' },
  { id: 'high', name: 'High Pitch', description: 'Sharp, clear alert' },
  { id: 'pulse', name: 'Low Pulse', description: 'Deep, rhythmic alert' },
];

interface MatchResult {
  overall: number;
  confidence: number;
  features: {
    eyes: number;
    nose: number;
    mouth: number;
    contour: number;
  };
}

interface ReferenceFace {
  id: string;
  landmarks: any[];
  name: string;
  imageUrl: string;
  aspectRatio: number;
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const faceLandmarkerRef = useRef<FaceLandmarker | null>(null);
  const requestRef = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const referenceFileInputRef = useRef<HTMLInputElement>(null);
  
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [eyesOpen, setEyesOpen] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [threshold, setThreshold] = useState(0.015);
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLandmarksEnabled, setIsLandmarksEnabled] = useState(false);
  const [referenceFaces, setReferenceFaces] = useState<ReferenceFace[]>([]);
  const [matchResult, setMatchResult] = useState<MatchResult | null>(null);
  const [matchedFaceName, setMatchedFaceName] = useState<string | null>(null);
  const [isMatchingEnabled, setIsMatchingEnabled] = useState(false);
  const [isProcessingRefFace, setIsProcessingRefFace] = useState(false);
  const imageLandmarkerRef = useRef<FaceLandmarker | null>(null);
  
  // Sound States
  const [selectedSound, setSelectedSound] = useState<SoundType>('beep');
  const [customSoundUrl, setCustomSoundUrl] = useState<string | null>(null);
  const [customSoundName, setCustomSoundName] = useState<string | null>(null);

  // Camera Device States
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  // Enumerate available cameras
  const getDevices = useCallback(async () => {
    try {
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = allDevices.filter(device => device.kind === 'videoinput');
      setDevices(videoDevices);
      if (videoDevices.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoDevices[0].deviceId);
      }
    } catch (err) {
      console.error("Error enumerating devices:", err);
    }
  }, [selectedDeviceId]);

  useEffect(() => {
    getDevices();
    // Listen for device changes (e.g., plugging in a new camera)
    navigator.mediaDevices.addEventListener('devicechange', getDevices);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', getDevices);
    };
  }, [getDevices]);

  // Initialize Audio Context and play sound
  const playAlertSound = useCallback((previewSound?: SoundType) => {
    if (isMuted && !previewSound) return;
    
    const soundToPlay = previewSound || selectedSound;

    if (!audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    
    const ctx = audioContextRef.current;
    if (ctx.state === 'suspended') ctx.resume();

    if (soundToPlay === 'custom' && customSoundUrl) {
      const audio = new Audio(customSoundUrl);
      audio.play().catch(e => console.error("Failed to play custom sound", e));
      return;
    }

    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();
    
    oscillator.type = 'sine';
    
    switch (soundToPlay) {
      case 'high':
        oscillator.frequency.setValueAtTime(880, ctx.currentTime);
        break;
      case 'pulse':
        oscillator.type = 'square';
        oscillator.frequency.setValueAtTime(220, ctx.currentTime);
        break;
      case 'beep':
      default:
        oscillator.frequency.setValueAtTime(440, ctx.currentTime);
        break;
    }
    
    gainNode.gain.setValueAtTime(0.1, ctx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
    
    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);
    
    oscillator.start();
    oscillator.stop(ctx.currentTime + 0.2);
  }, [isMuted, selectedSound, customSoundUrl]);

  // Handle Custom Sound Upload
  const handleFileUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      if (customSoundUrl) URL.revokeObjectURL(customSoundUrl);
      const url = URL.createObjectURL(file);
      setCustomSoundUrl(url);
      setCustomSoundName(file.name);
      setSelectedSound('custom');
      // Play a preview
      const audio = new Audio(url);
      audio.play();
    }
  };

  const handleReferenceUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setIsProcessingRefFace(true);
      const imageUrl = URL.createObjectURL(file);
      const img = new Image();
      img.src = imageUrl;
      img.onload = async () => {
        try {
          if (!imageLandmarkerRef.current) {
            const filesetResolver = await FilesetResolver.forVisionTasks(
              "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.0/wasm"
            );
            imageLandmarkerRef.current = await FaceLandmarker.createFromOptions(filesetResolver, {
              baseOptions: {
                modelAssetPath: `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
                delegate: "GPU"
              },
              runningMode: "IMAGE",
              numFaces: 1
            });
          }
          
          const results = imageLandmarkerRef.current.detect(img);
          if (results.faceLandmarks && results.faceLandmarks.length > 0) {
            const newFace: ReferenceFace = {
              id: Math.random().toString(36).substr(2, 9),
              landmarks: results.faceLandmarks[0],
              name: file.name.split('.')[0],
              imageUrl: imageUrl,
              aspectRatio: img.width / img.height
            };
            setReferenceFaces(prev => [...prev, newFace]);
            setIsMatchingEnabled(true);
          } else {
            alert("No face detected in the uploaded image. Please try another one.");
          }
        } catch (err) {
          console.error("Error detecting face in reference image:", err);
          alert("Failed to process the reference image. Please try again.");
        } finally {
          setIsProcessingRefFace(false);
        }
      };
    }
  };

  const normalizeLandmarks = (landmarks: any[], aspectRatio: number) => {
    // 1. Scale X by aspect ratio to get "physical" coordinates
    const scaled = landmarks.map(lm => ({
      x: lm.x * aspectRatio,
      y: lm.y,
      z: lm.z * aspectRatio // Scale Z similarly to X
    }));

    // 2. Find centroid of eyes for translation
    // 33: Left eye outer, 263: Right eye outer
    const leftEye = scaled[33];
    const rightEye = scaled[263];
    const eyeCentroid = {
      x: (leftEye.x + rightEye.x) / 2,
      y: (leftEye.y + rightEye.y) / 2,
      z: (leftEye.z + rightEye.z) / 2
    };

    // 3. Translate to eye centroid
    const translated = scaled.map(lm => ({
      x: lm.x - eyeCentroid.x,
      y: lm.y - eyeCentroid.y,
      z: lm.z - eyeCentroid.z
    }));

    // 4. Calculate rotation to align eyes horizontally
    const dx = rightEye.x - leftEye.x;
    const dy = rightEye.y - leftEye.y;
    const angle = -Math.atan2(dy, dx);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    // 5. Rotate and Scale
    // Scale factor: distance between eyes should be 1.0
    const eyeDist = Math.sqrt(dx * dx + dy * dy);
    const scale = 1.0 / eyeDist;

    return translated.map(lm => ({
      x: (lm.x * cos - lm.y * sin) * scale,
      y: (lm.x * sin + lm.y * cos) * scale,
      z: lm.z * scale
    }));
  };

  const calculateSimilarity = (l1: any[], ar1: number, l2: any[], ar2: number): MatchResult => {
    const n1 = normalizeLandmarks(l1, ar1);
    const n2 = normalizeLandmarks(l2, ar2);

    const groups = {
      eyes: [33, 133, 157, 158, 159, 160, 161, 173, 246, 263, 362, 384, 385, 386, 387, 388, 398, 466],
      nose: [1, 2, 98, 327, 168, 197, 5, 4, 6, 195, 19, 94],
      mouth: [0, 13, 14, 17, 37, 39, 40, 61, 78, 80, 81, 82, 84, 87, 88, 91, 95, 146, 178, 181, 185, 191, 267, 269, 270, 291, 308, 310, 311, 312, 314, 317, 318, 321, 324, 375, 402, 405, 409, 415],
      contour: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
    };

    const calculateGroupDist = (indices: number[]) => {
      let dist = 0;
      indices.forEach(idx => {
        const dx = n1[idx].x - n2[idx].x;
        const dy = n1[idx].y - n2[idx].y;
        const dz = n1[idx].z - n2[idx].z;
        dist += Math.sqrt(dx * dx + dy * dy + dz * dz);
      });
      return dist / indices.length;
    };

    const eyeDist = calculateGroupDist(groups.eyes);
    const noseDist = calculateGroupDist(groups.nose);
    const mouthDist = calculateGroupDist(groups.mouth);
    const contourDist = calculateGroupDist(groups.contour);

    let totalDist = 0;
    for (let i = 0; i < n1.length; i++) {
      const dx = n1[i].x - n2[i].x;
      const dy = n1[i].y - n2[i].y;
      const dz = n1[i].z - n2[i].z;
      totalDist += Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    const avgDist = totalDist / n1.length;
    
    const scoreToPercent = (dist: number, threshold = 0.6) => Math.max(0, 100 * (1 - dist / threshold));

    // Confidence is higher when the distance is very low or when the features are consistent
    const variance = [eyeDist, noseDist, mouthDist, contourDist].reduce((acc, d) => acc + Math.pow(d - avgDist, 2), 0) / 4;
    const confidence = Math.max(0, 100 * (1 - variance / 0.05));

    return {
      overall: scoreToPercent(avgDist),
      confidence: confidence,
      features: {
        eyes: scoreToPercent(eyeDist, 0.5),
        nose: scoreToPercent(noseDist, 0.5),
        mouth: scoreToPercent(mouthDist, 0.5),
        contour: scoreToPercent(contourDist, 0.7)
      }
    };
  };

  // Initialize MediaPipe Face Landmarker
  useEffect(() => {
    async function initFaceLandmarker() {
      try {
        const filesetResolver = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.0/wasm"
        );
        const faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath: `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
            delegate: "GPU"
          },
          outputFaceBlendshapes: true,
          runningMode: "VIDEO",
          numFaces: 1
        });
        faceLandmarkerRef.current = faceLandmarker;
        setIsLoaded(true);
      } catch (err) {
        console.error("Failed to initialize Face Landmarker:", err);
        setError("Failed to load AI models. Please check your internet connection.");
      }
    }
    initFaceLandmarker();
  }, []);

  const startCamera = async () => {
    try {
      const constraints: MediaStreamConstraints = {
        video: { 
          deviceId: selectedDeviceId ? { exact: selectedDeviceId } : undefined,
          width: { ideal: 1280 }, 
          height: { ideal: 720 } 
        }
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play();
          setIsCameraOn(true);
          // Refresh devices list to get labels if they weren't available before
          getDevices();
        };
      }
    } catch (err) {
      console.error("Error accessing camera:", err);
      setError("Could not access camera. Please ensure you have granted permission and selected a valid device.");
    }
  };

  const stopCamera = () => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach(track => track.stop());
      videoRef.current.srcObject = null;
    }
    setIsCameraOn(false);
    if (requestRef.current) {
      cancelAnimationFrame(requestRef.current);
    }
    // Clear canvas
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
  };

  const detectEyes = useCallback(() => {
    if (!videoRef.current || !faceLandmarkerRef.current || !isCameraOn || !canvasRef.current) return;

    if (videoRef.current.readyState >= 2) {
      const startTimeMs = performance.now();
      const results = faceLandmarkerRef.current.detectForVideo(videoRef.current, startTimeMs);
      
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Match canvas size to video display size
      if (canvas.width !== videoRef.current.clientWidth || canvas.height !== videoRef.current.clientHeight) {
        canvas.width = videoRef.current.clientWidth;
        canvas.height = videoRef.current.clientHeight;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (results.faceLandmarks && results.faceLandmarks.length > 0) {
        const landmarks = results.faceLandmarks[0];
        const leftEyeDist = Math.abs(landmarks[LEFT_EYE_TOP].y - landmarks[LEFT_EYE_BOTTOM].y);
        const rightEyeDist = Math.abs(landmarks[RIGHT_EYE_TOP].y - landmarks[RIGHT_EYE_BOTTOM].y);
        const avgDist = (leftEyeDist + rightEyeDist) / 2;
        const areOpen = avgDist > threshold;

        if (eyesOpen && !areOpen) {
          playAlertSound();
        }
        setEyesOpen(areOpen);

        // Draw circles on eyes
        const color = areOpen ? '#22c55e' : '#ef4444'; // Green if open, Red if closed
        
        [LEFT_IRIS_CENTER, RIGHT_IRIS_CENTER].forEach(idx => {
          const x = landmarks[idx].x * canvas.width;
          const y = landmarks[idx].y * canvas.height;
          
          ctx.beginPath();
          ctx.arc(x, y, 15, 0, 2 * Math.PI);
          ctx.fillStyle = color + '44'; // Transparent fill
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 3;
          ctx.stroke();
          
          // Inner dot
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        });

        // Landmarks Visualization
        if (isLandmarksEnabled) {
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = 0.5;
          landmarks.forEach(lm => {
            const px = lm.x * canvas.width;
            const py = lm.y * canvas.height;
            ctx.beginPath();
            ctx.arc(px, py, 1, 0, 2 * Math.PI);
            ctx.fill();
          });
          ctx.globalAlpha = 1.0;
        }

        // Face Matching
        if (isMatchingEnabled && referenceFaces.length > 0) {
          let bestMatch: MatchResult | null = null;
          let bestName = null;
          const videoAspectRatio = canvas.width / canvas.height;

          referenceFaces.forEach(ref => {
            const result = calculateSimilarity(landmarks, videoAspectRatio, ref.landmarks, ref.aspectRatio);
            if (!bestMatch || result.overall > bestMatch.overall) {
              bestMatch = result;
              bestName = ref.name;
            }
          });

          setMatchResult(bestMatch);
          setMatchedFaceName(bestName);

          // Draw match percentage on canvas
          if (bestMatch) {
            const color = bestMatch.overall > 80 ? '#22c55e' : bestMatch.overall > 50 ? '#eab308' : '#ef4444';
            
            // We need to draw the text flipped because the canvas is mirrored via CSS
            const drawFlippedText = (text: string, tx: number, ty: number, font: string, fillStyle: string) => {
              ctx.save();
              ctx.font = font;
              ctx.fillStyle = fillStyle;
              // The canvas is mirrored via CSS scale-x-[-1]
              // To make text readable, we flip it back
              // To appear at tx on screen, we draw at canvas.width - tx on canvas
              ctx.translate(canvas.width - tx, ty);
              ctx.scale(-1, 1);
              ctx.fillText(text, 0, 0);
              ctx.restore();
            };

            const boxWidth = 220;
            const boxHeight = 50;
            const boxX = 20; // Target X on screen
            const boxY = canvas.height - 70;

            ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
            // Draw box at canvas.width - boxX - boxWidth to appear at boxX on screen
            ctx.roundRect(canvas.width - boxX - boxWidth, boxY, boxWidth, boxHeight, 10);
            ctx.fill();

            drawFlippedText(`MATCH: ${bestMatch.overall.toFixed(1)}%`, 40, canvas.height - 48, 'bold 16px Inter', color);
            drawFlippedText(`ID: ${bestName}`, 40, canvas.height - 35, '10px Inter', 'rgba(255, 255, 255, 0.7)');
            
            // Small bar
            ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
            ctx.fillRect(canvas.width - 40 - 140, canvas.height - 28, 140, 4);
            ctx.fillStyle = color;
            ctx.fillRect(canvas.width - 40 - 140, canvas.height - 28, 140 * (bestMatch.overall / 100), 4);
          }
        } else {
          setMatchResult(null);
          setMatchedFaceName(null);
        }
      }
    }

    requestRef.current = requestAnimationFrame(detectEyes);
  }, [isCameraOn, threshold, eyesOpen, playAlertSound, isLandmarksEnabled, isMatchingEnabled, referenceFaces]);

  useEffect(() => {
    if (isCameraOn) {
      requestRef.current = requestAnimationFrame(detectEyes);
    }
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [isCameraOn, detectEyes]);

  // Log eye state changes to console for debugging and analysis
  useEffect(() => {
    if (!isCameraOn) return;
    const timestamp = new Date().toLocaleTimeString();
    console.log(`[${timestamp}] Eyes are now: ${eyesOpen ? 'OPEN' : 'CLOSED'}`);
  }, [eyesOpen, isCameraOn]);

  return (
    <div className="fixed inset-0 bg-black overflow-hidden">
      {/* Full Screen Video */}
      <video 
        ref={videoRef} 
        className="absolute inset-0 w-full h-full object-cover scale-x-[-1]"
        playsInline
        muted
      />
      
      {/* Eye Visualization Canvas */}
      <canvas 
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none scale-x-[-1]"
      />

      {/* Console Controls: Top Left */}
      <div className="absolute top-6 left-6 z-50 flex flex-col gap-4">
        <button 
          onClick={() => setIsLandmarksEnabled(!isLandmarksEnabled)}
          className={`p-3 rounded-full backdrop-blur-md border transition-all shadow-xl flex items-center gap-3 px-5 group ${
            isLandmarksEnabled 
            ? 'bg-purple-500/20 border-purple-500 text-purple-400' 
            : 'bg-black/40 border-white/10 text-white/70 hover:bg-black/60'
          }`}
        >
          <Activity className={`w-6 h-6 transition-transform duration-500 ${isLandmarksEnabled ? 'scale-110' : 'group-hover:scale-110'}`} />
          <span className="text-[10px] font-bold uppercase tracking-widest">Landmarks</span>
          {isLandmarksEnabled && (
            <span className="flex h-2 w-2 rounded-full bg-purple-400 animate-pulse" />
          )}
        </button>

        <button 
          onClick={() => {
            if (referenceFaces.length > 0) {
              setIsMatchingEnabled(!isMatchingEnabled);
            } else {
              referenceFileInputRef.current?.click();
            }
          }}
          className={`p-3 rounded-full backdrop-blur-md border transition-all shadow-xl flex items-center gap-3 px-5 group ${
            isMatchingEnabled 
            ? 'bg-green-500/20 border-green-500 text-green-400' 
            : 'bg-black/40 border-white/10 text-white/70 hover:bg-black/60'
          }`}
        >
          <ScanFace className={`w-6 h-6 transition-transform duration-500 ${isMatchingEnabled ? 'scale-110' : 'group-hover:scale-110'}`} />
          <div className="flex flex-col items-start">
            <span className="text-[10px] font-bold uppercase tracking-widest">
              {referenceFaces.length > 0 ? (isMatchingEnabled ? 'Matching Active' : 'Enable Matching') : 'Upload Ref Face'}
            </span>
            {matchResult && (
              <span className="text-[8px] font-mono opacity-80">{matchResult.overall.toFixed(1)}% Match ({matchedFaceName})</span>
            )}
          </div>
          {isMatchingEnabled && (
            <span className="flex h-2 w-2 rounded-full bg-green-400 animate-pulse" />
          )}
        </button>

        {referenceFaces.length > 0 && (
          <div className="flex flex-col gap-2 ml-5">
            <div className="flex items-center gap-2">
              <button 
                onClick={() => referenceFileInputRef.current?.click()}
                className="text-[10px] font-bold text-zinc-500 hover:text-blue-400 uppercase tracking-widest flex items-center gap-2"
              >
                <Upload className="w-3 h-3" /> Add Face
              </button>
              <span className="text-zinc-700">|</span>
              <button 
                onClick={() => {
                  setReferenceFaces([]);
                  setIsMatchingEnabled(false);
                  setMatchResult(null);
                  setMatchedFaceName(null);
                }}
                className="text-[10px] font-bold text-zinc-500 hover:text-red-400 uppercase tracking-widest flex items-center gap-2"
              >
                <X className="w-3 h-3" /> Clear All
              </button>
            </div>
            
            {/* Reference Faces List */}
            <div className="flex gap-2 mt-1 overflow-x-auto max-w-[200px] pb-2 scrollbar-hide">
              {referenceFaces.map(face => (
                <div key={face.id} className="relative group flex-shrink-0">
                  <img 
                    src={face.imageUrl} 
                    alt={face.name} 
                    className="w-8 h-8 rounded-lg object-cover border border-white/10"
                    referrerPolicy="no-referrer"
                  />
                  <button 
                    onClick={() => setReferenceFaces(prev => prev.filter(f => f.id !== face.id))}
                    className="absolute -top-1 -right-1 bg-red-500 rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <X className="w-2 h-2 text-white" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <input 
          ref={referenceFileInputRef}
          type="file" 
          accept="image/*" 
          className="hidden" 
          onChange={handleReferenceUpload}
        />
      </div>

      {/* Match Indicator: Top Right Overlay */}
      <AnimatePresence>
        {isMatchingEnabled && matchResult && matchedFaceName && (
          <motion.div 
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="absolute top-24 right-6 z-50 flex flex-col items-end gap-3"
          >
            <div className="bg-black/40 backdrop-blur-xl border border-white/10 rounded-3xl p-5 shadow-2xl min-w-[240px]">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-blue-500/20 flex items-center justify-center border border-blue-500/30">
                    <ScanFace className="w-5 h-5 text-blue-400" />
                  </div>
                  <div>
                    <p className="text-[10px] text-zinc-500 uppercase tracking-widest font-bold">Identity</p>
                    <p className="text-white font-bold truncate max-w-[120px]">{matchedFaceName}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[10px] text-zinc-500 uppercase tracking-widest font-bold">Match</p>
                  <p className={`text-xl font-black ${matchResult.overall > 80 ? 'text-green-400' : matchResult.overall > 50 ? 'text-yellow-400' : 'text-red-400'}`}>
                    {Math.round(matchResult.overall)}%
                  </p>
                </div>
              </div>

              {/* Confidence Score */}
              <div className="mb-4 p-2 rounded-xl bg-white/5 border border-white/5">
                <div className="flex justify-between items-center mb-1">
                  <span className="text-[9px] text-zinc-400 uppercase tracking-tighter">AI Confidence</span>
                  <span className="text-[10px] text-white font-mono">{Math.round(matchResult.confidence)}%</span>
                </div>
                <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
                  <motion.div 
                    className="h-full bg-blue-500"
                    initial={{ width: 0 }}
                    animate={{ width: `${matchResult.confidence}%` }}
                  />
                </div>
              </div>

              {/* Feature Breakdown */}
              <div className="space-y-2">
                <p className="text-[9px] text-zinc-500 uppercase tracking-widest font-bold mb-1">Feature Analysis</p>
                {[
                  { label: 'Eyes', value: matchResult.features.eyes },
                  { label: 'Nose', value: matchResult.features.nose },
                  { label: 'Mouth', value: matchResult.features.mouth },
                  { label: 'Contour', value: matchResult.features.contour },
                ].map((feature) => (
                  <div key={feature.label} className="flex items-center gap-3">
                    <span className="text-[10px] text-zinc-400 w-12">{feature.label}</span>
                    <div className="flex-1 h-1 bg-white/5 rounded-full overflow-hidden">
                      <motion.div 
                        className={`h-full ${feature.value > 80 ? 'bg-green-500' : feature.value > 50 ? 'bg-yellow-500' : 'bg-red-500'}`}
                        initial={{ width: 0 }}
                        animate={{ width: `${feature.value}%` }}
                      />
                    </div>
                    <span className="text-[9px] text-zinc-500 font-mono w-6 text-right">{Math.round(feature.value)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Minimal UI: Settings Button Top Right */}
      <div className="absolute top-6 right-6 z-50">
        <button 
          onClick={() => setShowSettings(true)}
          className="p-3 rounded-full bg-black/40 backdrop-blur-md border border-white/10 hover:bg-black/60 transition-all shadow-xl group"
        >
          <Settings className="w-6 h-6 text-white/70 group-hover:text-white group-hover:rotate-90 transition-all duration-500" />
        </button>
      </div>

      {/* Initial Start Overlay */}
      {!isCameraOn && isLoaded && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm z-40">
          <motion.button
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            onClick={startCamera}
            className="px-12 py-6 rounded-3xl bg-white text-black font-bold text-xl shadow-2xl hover:scale-105 active:scale-95 transition-all flex items-center gap-4"
          >
            <Camera className="w-6 h-6" />
            Start Monitoring
          </motion.button>
        </div>
      )}

      {/* Loading State */}
      {!isLoaded && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black z-50">
          <div className="flex flex-col items-center gap-6">
            <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <div className="text-center">
              <h2 className="text-xl font-bold text-white mb-2">Eye Guardian</h2>
              <p className="text-zinc-500 text-sm font-medium uppercase tracking-widest">Initializing AI Engine...</p>
            </div>
          </div>
        </div>
      )}

      {/* Processing Reference Face State */}
      {isProcessingRefFace && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm z-[70]">
          <div className="flex flex-col items-center gap-6 p-10 rounded-[2.5rem] bg-zinc-900 border border-zinc-800 shadow-2xl">
            <div className="w-12 h-12 border-4 border-green-500 border-t-transparent rounded-full animate-spin" />
            <div className="text-center">
              <h2 className="text-xl font-bold text-white mb-2">Analyzing Face</h2>
              <p className="text-zinc-500 text-sm font-medium uppercase tracking-widest">Extracting Landmarks...</p>
            </div>
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black z-50 px-8 text-center">
          <div className="max-w-md flex flex-col items-center gap-6">
            <div className="w-16 h-16 rounded-full bg-red-500/20 flex items-center justify-center">
              <Info className="w-8 h-8 text-red-500" />
            </div>
            <p className="text-red-400 font-medium text-lg">{error}</p>
            <button 
              onClick={() => window.location.reload()}
              className="px-8 py-3 rounded-2xl bg-zinc-800 hover:bg-zinc-700 transition-all text-white font-bold"
            >
              Try Again
            </button>
          </div>
        </div>
      )}

      {/* Settings Panel */}
      <AnimatePresence>
        {showSettings && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center px-6 bg-black/80 backdrop-blur-md overflow-y-auto py-12"
            onClick={() => setShowSettings(false)}
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="w-full max-w-lg bg-zinc-900 border border-zinc-800 rounded-[2.5rem] p-10 shadow-2xl relative"
              onClick={e => e.stopPropagation()}
            >
              <button 
                onClick={() => setShowSettings(false)} 
                className="absolute top-8 right-8 p-2 rounded-full hover:bg-zinc-800 text-zinc-500 hover:text-white transition-colors"
              >
                <X className="w-6 h-6" />
              </button>

              <div className="mb-10">
                <h2 className="text-2xl font-bold text-white mb-1">Settings</h2>
                <p className="text-zinc-500 text-sm">Configure your monitoring preferences</p>
              </div>

              <div className="space-y-12">
                {/* Camera Selection Section */}
                <div className="space-y-6">
                  <div className="flex items-center gap-2">
                    <Camera className="w-4 h-4 text-blue-400" />
                    <label className="text-sm font-bold text-zinc-400 uppercase tracking-widest">Select Camera</label>
                  </div>
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => {
                      setSelectedDeviceId(e.target.value);
                      if (isCameraOn) {
                        // Restart camera with new device
                        stopCamera();
                        setTimeout(() => startCamera(), 100);
                      }
                    }}
                    className="w-full bg-zinc-800 border border-zinc-700 text-white rounded-2xl p-4 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all appearance-none cursor-pointer"
                  >
                    {devices.length === 0 ? (
                      <option value="">No cameras found</option>
                    ) : (
                      devices.map((device, index) => (
                        <option key={device.deviceId} value={device.deviceId}>
                          {device.label || `Camera ${index + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-medium">
                    Choose which camera to use for monitoring.
                  </p>
                </div>

                {/* Camera Toggle */}
                <div className="flex items-center justify-between p-6 rounded-3xl bg-zinc-800/50 border border-zinc-800">
                  <div className="flex items-center gap-4">
                    <div className={`p-3 rounded-2xl ${isCameraOn ? 'bg-green-500/10 text-green-500' : 'bg-zinc-700 text-zinc-400'}`}>
                      {isCameraOn ? <Camera className="w-6 h-6" /> : <CameraOff className="w-6 h-6" />}
                    </div>
                    <div>
                      <p className="font-bold text-white">Camera Status</p>
                      <p className="text-xs text-zinc-500">{isCameraOn ? 'Active' : 'Inactive'}</p>
                    </div>
                  </div>
                  <button
                    onClick={isCameraOn ? stopCamera : startCamera}
                    className={`px-6 py-2.5 rounded-xl font-bold text-sm transition-all ${
                      isCameraOn 
                      ? 'bg-red-500/10 text-red-500 hover:bg-red-500/20' 
                      : 'bg-white text-black hover:bg-zinc-200'
                    }`}
                  >
                    {isCameraOn ? 'Stop' : 'Start'}
                  </button>
                </div>

                {/* Sensitivity Section */}
                <div className="space-y-6">
                  <div className="flex justify-between items-center">
                    <label className="text-sm font-bold text-zinc-400 uppercase tracking-widest">Sensitivity</label>
                    <span className="px-3 py-1 rounded-lg bg-blue-500/10 text-blue-400 font-mono text-sm">{(threshold * 1000).toFixed(0)}</span>
                  </div>
                  <input 
                    type="range" 
                    min="0.005" 
                    max="0.03" 
                    step="0.001"
                    value={threshold}
                    onChange={(e) => setThreshold(parseFloat(e.target.value))}
                    className="w-full h-2 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                  <div className="flex justify-between text-[10px] text-zinc-600 font-bold uppercase tracking-widest">
                    <span>Less Sensitive</span>
                    <span>More Sensitive</span>
                  </div>
                </div>

                {/* Sound Selection Section */}
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Music className="w-4 h-4 text-blue-400" />
                      <label className="text-sm font-bold text-zinc-400 uppercase tracking-widest">Alert Sound</label>
                    </div>
                    <button 
                      onClick={() => setIsMuted(!isMuted)}
                      className={`p-2 rounded-lg transition-colors ${isMuted ? 'text-red-500 bg-red-500/10' : 'text-zinc-500 hover:text-white'}`}
                    >
                      {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                    </button>
                  </div>
                  
                  <div className="grid grid-cols-1 gap-3">
                    {PREDEFINED_SOUNDS.map((sound) => (
                      <button
                        key={sound.id}
                        onClick={() => {
                          setSelectedSound(sound.id);
                          playAlertSound(sound.id);
                        }}
                        className={`flex items-center justify-between p-5 rounded-3xl border transition-all ${
                          selectedSound === sound.id 
                          ? 'bg-blue-500/10 border-blue-500/50 text-blue-400' 
                          : 'bg-zinc-800/30 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                        }`}
                      >
                        <div className="text-left">
                          <p className="font-bold text-sm">{sound.name}</p>
                          <p className="text-[10px] opacity-60 uppercase tracking-widest mt-1">{sound.description}</p>
                        </div>
                        <div className="flex items-center gap-3">
                          <Play className="w-5 h-5 opacity-40 hover:opacity-100 transition-opacity" onClick={(e) => { e.stopPropagation(); playAlertSound(sound.id); }} />
                          {selectedSound === sound.id && <Check className="w-5 h-5" />}
                        </div>
                      </button>
                    ))}

                    {/* Custom Sound Option */}
                    <div className="space-y-3">
                      <button
                        onClick={() => {
                          if (customSoundUrl) {
                            setSelectedSound('custom');
                            playAlertSound('custom');
                          } else {
                            fileInputRef.current?.click();
                          }
                        }}
                        className={`w-full flex items-center justify-between p-5 rounded-3xl border transition-all ${
                          selectedSound === 'custom' 
                          ? 'bg-blue-500/10 border-blue-500/50 text-blue-400' 
                          : 'bg-zinc-800/30 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                        }`}
                      >
                        <div className="text-left">
                          <p className="font-bold text-sm">{customSoundName || 'Custom Sound'}</p>
                          <p className="text-[10px] opacity-60 uppercase tracking-widest mt-1">
                            {customSoundUrl ? 'Uploaded file' : 'Upload .mp3 or .wav'}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          {customSoundUrl ? (
                            <Play className="w-5 h-5 opacity-40 hover:opacity-100 transition-opacity" onClick={(e) => { e.stopPropagation(); playAlertSound('custom'); }} />
                          ) : (
                            <Upload className="w-5 h-5 opacity-40" />
                          )}
                          {selectedSound === 'custom' && <Check className="w-5 h-5" />}
                        </div>
                      </button>
                      
                      {customSoundUrl && (
                        <button 
                          onClick={() => fileInputRef.current?.click()}
                          className="text-[10px] font-bold text-zinc-500 hover:text-blue-400 uppercase tracking-widest flex items-center gap-2 ml-5"
                        >
                          <Upload className="w-3 h-3" /> Change File
                        </button>
                      )}
                      
                      <input 
                        ref={fileInputRef}
                        type="file" 
                        accept="audio/*" 
                        className="hidden" 
                        onChange={handleFileUpload}
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-8 border-t border-zinc-800 flex items-start gap-4 text-zinc-500">
                  <Info className="w-5 h-5 mt-0.5" />
                  <p className="text-xs leading-relaxed uppercase tracking-wider font-medium">
                    Privacy: Processing is 100% local. No data leaves your device.
                  </p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}


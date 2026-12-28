//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 씬 뷰어의 화면 글자. (글 이름 → [한국어, 영어])
//==============================================================================
const VIEWER_TEXT_TABLE = {
	file: ["파일", "File"],
	view: ["보기", "View"],
	language: ["언어", "Language"],
	openFiles: ["파일 열기...", "Open Files..."],
	downloadScene: ["씬 파일 내려받기", "Download Scene File"],
	downloadImage: ["화면을 그림으로 내려받기", "Download Screen as Image"],
	fitModel: ["모델에 맞추기", "Fit to Model"],
	resetScene: ["처음 값으로 되돌리기", "Reset Scene"],
	togglePanels: ["옆 칸 감추기", "Hide Panels"],
	scenes: ["씬", "SCENES"],
	objects: ["물체", "OBJECTS"],
	screen: ["화면", "VIEW"],
	settings: ["설정", "SETTINGS"],
	studioScene: ["스튜디오 (중립 배경, 세 빛)", "Studio (neutral, three lights)"],
	toonScene: ["툰 캐릭터", "Toon Character"],
	realisticScene: ["실사 재질 (하늘과 반사)", "Realistic Material (sky and reflection)"],
	slotEmpty: ["빈 자리", "empty slot"],
	dropHint: ["모델(.glb, .vrm, .fbx)이나 씬(.scene3d.json)을 끌어다 놓으세요", "Drop a model (.glb, .vrm, .fbx) or a scene (.scene3d.json)"],
	controlHint: ["끌기: 돌리기, 오른쪽 끌기: 옮기기, 휠: 확대, 두 번 누르기: 맞추기", "Drag: rotate, right drag: pan, wheel: zoom, double click: fit"],
	loading: ["읽는 중...", "Loading..."],
	loadFailed: ["읽지 못했습니다", "Could not load"],
	ready: ["준비됨", "Ready"],
	readyWithWarnings: ["준비됨, 다 읽지 못한 것이 있습니다", "Ready with warnings"],
	model: ["모델", "Model"],
	modelFile: ["파일", "File"],
	modelSize: ["크기 (원래)", "Size (original)"],
	modelParts: ["부품, 삼각형", "Parts, triangles"],
	fitSize: ["맞춘 크기", "Fitted size"],
	animation: ["애니메이션", "Animation"],
	restPose: ["(기본 자세)", "(rest pose)"],
	clip: ["클립", "Clip"],
	isPlaying: ["재생", "Play"],
	clipTime: ["시각 (초)", "Time (sec)"],
	timeScale: ["빠르기", "Speed"],
	camera: ["카메라", "Camera"],
	cameraName: ["카메라", "Camera"],
	fieldOfView: ["시야각 (도)", "Field of view (deg)"],
	isOrthographic: ["직교", "Orthographic"],
	isCameraFitted: ["모델에 맞춤", "Fit to model"],
	sun: ["해", "Sun"],
	azimuth: ["방위 (도)", "Azimuth (deg)"],
	elevation: ["높이 (도)", "Elevation (deg)"],
	intensity: ["세기", "Intensity"],
	color: ["색", "Color"],
	hasShadow: ["그림자", "Shadow"],
	shadowStrength: ["그림자 진하기", "Shadow strength"],
	shadowFilter: ["그림자 거르기", "Shadow filter"],
	ambientLight: ["바탕빛과 채움 빛", "Ambient and Fill"],
	skyColor: ["하늘 쪽 바탕빛", "Sky ambient"],
	groundColor: ["땅 쪽 바탕빛", "Ground ambient"],
	fillColor: ["채움 빛", "Fill light"],
	environment: ["환경", "Environment"],
	environmentKind: ["환경", "Source"],
	environmentNone: ["없음", "none"],
	environmentSky: ["절차 하늘", "procedural sky"],
	environmentFile: ["그림 파일", "image file"],
	exposure: ["노출", "Exposure"],
	rotation: ["회전 (도)", "Rotation (deg)"],
	reflectionIntensity: ["반사 세기", "Reflection"],
	isSkyVisible: ["하늘 보이기", "Show sky"],
	skyBlur: ["하늘 흐림", "Sky blur"],
	backgroundColor: ["배경색", "Background"],
	backgroundAlpha: ["배경 불투명도", "Background alpha"],
	hasFog: ["안개", "Fog"],
	postProcess: ["후처리", "Post Processing"],
	isEnabled: ["켜기", "Enabled"],
	toneMapping: ["톤매핑", "Tone mapping"],
	hasBloom: ["블룸", "Bloom"],
	bloomStrength: ["블룸 세기", "Bloom strength"],
	bloomThreshold: ["블룸 문턱", "Bloom threshold"],
	hasAmbientOcclusion: ["모서리 어둠", "Ambient occlusion"],
	ambientOcclusionIntensity: ["모서리 어둠 세기", "Occlusion intensity"],
	ambientOcclusionRadius: ["모서리 어둠 반지름", "Occlusion radius"],
	hasScreenReflection: ["화면 공간 반사", "Screen reflection"],
	saturation: ["채도", "Saturation"],
	contrast: ["대비", "Contrast"],
	vignette: ["가장자리 어둡게", "Vignette"],
	hasFxaa: ["FXAA", "FXAA"],
	outline: ["바깥선", "Outline"],
	outlineWidth: ["굵기 (픽셀)", "Width (px)"],
	noSlot: ["이 씬에는 빈 자리가 없어 물체 \"model\" 을 더했습니다", "This scene has no slot, so an object named \"model\" was added"],
	missingFiles: ["없는 파일이 있습니다. 함께 끌어다 놓으세요", "Some files are missing. Drop them together"],
};

let languageIndex = 1;


//==============================================================================
// 화면 언어 고르기.
//==============================================================================
/**
 * @param { string } language - "ko" 나 "en". (그 밖은 영어)
 */
export function setViewerLanguage(language) {
	languageIndex = language === "ko" ? 0 : 1;
	System.document.documentElement.lang = getViewerLanguage();
}

//==============================================================================
// 화면 언어 반환.
//==============================================================================
/**
 * @returns { string } "ko" 나 "en".
 */
export function getViewerLanguage() {
	return languageIndex === 0 ? "ko" : "en";
}

//==============================================================================
// 화면 글자 읽기.
//==============================================================================
/**
 * @param { string } name - 글 이름.
 * @returns { string } 지금 언어의 글.
 */
export function readViewerText(name) {
	return VIEWER_TEXT_TABLE[name][languageIndex];
}

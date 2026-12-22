//==============================================================================
// 새 게임 프로젝트의 시작 파일. (tools/project.cjs create 가 만든다)
// - 빈 장면 하나에 엔진 이름과 사이트 링크만 그린다. 여기서부터 게임을 짓는다.
// - 빌드: node <엔진>/tools/project.cjs build --script main.js --input . --output build/web
//==============================================================================
import { Engine, EngineConfiguration, Scene, Vector2, Colors, QualityLevel, TextAlign, TextBaseline } from "./vanilla.js";


//==============================================================================
// 첫 장면.
//==============================================================================
class MainScene extends Scene {
	//==============================================================================
	// 이전 출력. (배경을 칠한다)
	//==============================================================================
	preDraw(graphic) {
		super.preDraw(graphic);
		this.drawSceneBackground(graphic);
	}

	//==============================================================================
	// 출력.
	//==============================================================================
	draw(graphic) {
		super.draw(graphic);
		graphic.setFillColor(Colors.white);
		graphic.setTextAlign(TextAlign.center);
		graphic.setTextBaseline(TextBaseline.middle);
		graphic.setFontString("48px sans-serif");
		graphic.drawFillText("vanilla.js", 640, 330);
		graphic.setFontString("16px sans-serif");
		graphic.drawFillText("VANILLAPUNCH.COM", 640, 680);
	}
}

//==============================================================================
// 시작.
//==============================================================================
const engineConfiguration = new EngineConfiguration();
engineConfiguration.title = "vanilla.js";
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
engineConfiguration.autoResizeOnWindowResize = true;
// 품질 단계: vanilla.js 트랙 기본 셋업은 낮음에서 보통이다. 고른 단계가 이 게임의 처음 화면이다. (높음, 최고도 고를 수 있다)
engineConfiguration.qualityLevel = QualityLevel.medium;
const engine = new Engine(engineConfiguration);
engine.run(new MainScene());

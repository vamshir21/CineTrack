// Run against the Android debug Kotlin classes and kotlin-stdlib using java -ea.
import com.cinetrack.tv.data.model.PlaybackSegment;
import static com.cinetrack.tv.ui.screens.UpNextKt.upNextCue;
import java.util.List;

class UpNextTest {
    public static void main(String[] args) {
        var chapter = List.of(new PlaybackSegment(40000, 120000, "credits", "chapter"));
        var bonus = List.of(new PlaybackSegment(40000, 90000, "credits", "chapter"));
        var estimated = List.of(new PlaybackSegment(40000, 120000, "credits", "video"));
        assert upNextCue(39999, 120000, chapter, true, false, false) == null;
        assert upNextCue(40000, 120000, chapter, true, false, false).getTimed();
        assert !upNextCue(40000, 120000, chapter, false, false, false).getTimed();
        assert !upNextCue(40000, 120000, chapter, true, true, false).getTimed();
        assert upNextCue(40000, 120000, chapter, true, false, true) == null;
        assert !upNextCue(40000, 120000, estimated, true, false, false).getTimed();
        assert !upNextCue(40000, 120000, bonus, true, false, false).getTimed();
        assert upNextCue(90000, 120000, bonus, true, false, false) == null;
        assert upNextCue(119000, 120000, bonus, true, false, false) == null;
        assert upNextCue(107999, 120000, List.of(), true, false, false) == null;
        assert upNextCue(108000, 120000, List.of(), true, false, false).getFallback();
        assert upNextCue(0, 0, List.of(), true, false, false) == null;
        System.out.println("TV up-next timing checks passed");
    }
}

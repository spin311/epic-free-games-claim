import {t} from "@/entrypoints/utils/i18n.ts";
import {openProblemReport} from "@/entrypoints/utils/problemReport.ts";

function Footer() {
    return (
        <footer className="app-footer">
            <a href="https://github.com/spin311/epic-free-games-claim" target="_blank" rel="noopener noreferrer">GitHub</a>
            <button type="button" className="link-button" onClick={() => void openProblemReport()}>
                {t("reportProblemFooter")}
            </button>
            <a href="https://svitspindler.com/contact" target="_blank" rel="noopener noreferrer">{t("footerContact")}</a>
            <a href="https://svitspindler.com/donate?src=epic-free-games-claim-footer" target="_blank" rel="noopener noreferrer">{t("footerDonate")}</a>
        </footer>
    );
}

export default Footer;

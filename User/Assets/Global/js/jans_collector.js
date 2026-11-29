document.documentElement.classList.add('jans-pwa-theme');

$(function() {
  $('.word_item .checkboxes > input[type="radio"]').each(function() {
    $(this)
      .wrap('<label class="rating-choice"></label>')
      .after($('<span></span>').text(this.value));
  });
});